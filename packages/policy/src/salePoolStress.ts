import { MAX_U64 } from "./amounts.ts";
import { BPS, floor, ppm, VALUE } from "./saleMath.ts";
import type { PoolSale } from "./salePool.ts";

export interface PoolShift {
  dropBps: number;
  exitBps: number;
  reason: PoolSale["reason"];
  unfilled: bigint;
  poolOutput: bigint | null;
  bookNet: bigint | null;
  net: bigint | null;
  margin: bigint | null;
  effectivePrice: bigint | null;
  lossPpm: bigint | null;
  passes: boolean;
}

interface Pressure {
  x: bigint;
  y: bigint;
  fee: bigint;
  fixed: bigint;
  reference: bigint;
  target: bigint;
  quantity: bigint;
  bookGross: bigint;
  bookFee: bigint;
  amount: bigint;
  missingBook: bigint;
  belowMinimum: boolean;
}

const square = (n:bigint) => n*n;

/**
 * Reprice an ideal constant-product pool without assuming a seller or an
 * intervening fee. With spot ratio r, reserves become x/sqrt(r), y*sqrt(r).
 * Optional exit scales both equally. Keep the quote exact despite irrational
 * intermediate reserves by testing integer outputs before rounding.
 */
export function poolStress(input:Pressure, normal:PoolSale, exit:PoolSale, moveBps:number) {
  const {x,y,fee,fixed,reference,target,quantity,bookGross,bookFee,amount,missingBook,belowMinimum}=input;
  const adjusted = amount * (BPS-fee);
  const notional=reference*quantity;

  function quote(dropBps:number, exitBps:number):PoolShift {
    const left = BPS - BigInt(exitBps);
    const r = BPS - BigInt(dropBps);
    const radicand = BPS * r;
    const principal = square(x*left) * BPS;
    const available = principal >= square(BPS)*r && square(y*left)*r >= BPS**3n;
    const capacity = principal <= square((MAX_U64-amount)*BPS) * r;
    let output=0n;
    if (available && capacity) {
      // Output = left*y*adjusted*r / [BPS*(left*x*BPS + adjusted*sqrt(BPS*r))].
      // After isolating the square root, check the sign before squaring.
      const numerator = left*y*adjusted*r;
      const rational = BPS*left*x*BPS;
      const root = square(BPS*adjusted)*radicand;
      let high=y;
      while (output<high) {
        const mid = (output+high+1n)/2n;
        const remainder=numerator-rational*mid;
        if (remainder>=0n && square(remainder)>=root*square(mid)) output=mid;
        else high=mid-1n;
      }
    }
    const bookNet = missingBook ? null : bookGross*r*(BPS-bookFee)/(VALUE*BPS*BPS);
    const net = bookNet===null || !output ? null : bookNet+output-fixed;
    return {
      dropBps,exitBps,reason:!available?"withdrawn":!capacity?"capacity":!output?"dust":
        belowMinimum?"minimum":missingBook?"depth":"complete",
      unfilled:missingBook+(output?0n:amount),poolOutput:output||null,bookNet,net,
      margin:net===null ? null : net-target, passes:net!==null && net>=target,
      effectivePrice:net===null ? null : floor(net*VALUE,quantity),
      lossPpm:net===null ? null : ppm(notional-net*VALUE,notional),
    };
  }

  function path(start:PoolSale) {
    const base=quote(0,start.exitBps);
    if (base.net!==start.net || base.poolOutput!==start.poolOutput || base.bookNet!==start.bookNet ||
      base.reason!==start.reason || base.unfilled!==start.unfilled) {
      throw new Error("The pool price test does not match the initial route.");
    }
    const moved=quote(moveBps,start.exitBps);
    // Lower bid prices never increase book proceeds. With fixed pool product,
    // x increases and y decreases, reducing pool output and available capacity.
    if (!base.passes) return {base,moved,firstFailure:null,previous:null};
    let low=0,high=9999;
    if (quote(high,start.exitBps).passes) return {base,moved,firstFailure:null,previous:null};
    while (high-low>1) {
      const mid=Math.floor((low+high)/2);
      if (quote(mid,start.exitBps).passes) low=mid;
      else high=mid;
    }
    return {base,moved,firstFailure:quote(high,start.exitBps),previous:quote(low,start.exitBps)};
  }
  return {initial:path(normal),withdrawn:path(exit)};
}

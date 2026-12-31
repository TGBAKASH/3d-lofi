import { D, Q64, holding, integer, scale, uint } from "./money.ts";
import type { Pool, Range, Token } from "./model.ts";

export const MIN_TICK=-443636, MAX_TICK=443636;
export const spot = (sqrtX64: string | bigint, a: number, b: number) =>
  new D(uint(sqrtX64,128)).div(Q64.toString()).pow(2).mul(scale(a)).div(scale(b));

export function rangeState(pool: Pool, lower: number, upper: number, liquidity: string,
    tickSqrt:(tick:number)=>bigint): Range {
  integer(lower,MIN_TICK,MAX_TICK);
  integer(upper,MIN_TICK,MAX_TICK);
  if (lower>=upper || lower%pool.spacing!==0 || upper%pool.spacing!==0) throw Error("Misaligned position range");
  return {lower,upper,liquidity:uint(liquidity,128),
    min:spot(tickSqrt(lower),pool.a.decimals,pool.b.decimals).toFixed(),
    max:spot(tickSqrt(upper),pool.a.decimals,pool.b.decimals).toFixed(),
    active:liquidity!=="0" && pool.tick>=lower && pool.tick<upper};
}

// A burn rounds down each resulting coin only once. Current sqrt price is
// clamped to the range, with every intermediate held as an integer.
export function underlying(liquidity: bigint, current: bigint, lower: bigint, upper: bigint) {
  if(liquidity<0n || current<=0n || lower<=0n || upper<=lower) throw Error("Invalid CLMM inputs");
  const x=current<lower?lower:current>upper?upper:current;
  return [liquidity*(upper-x)*Q64/(upper*x),liquidity*(x-lower)/Q64] as const;
}
export function composition(pool: {a:Token;b:Token;sqrtX64:string},range: Range, tickSqrt:(tick:number)=>bigint) {
  const [a,b]=underlying(BigInt(range.liquidity),BigInt(pool.sqrtX64),tickSqrt(range.lower),tickSqrt(range.upper));
  return [holding(pool.a,a),holding(pool.b,b)];
}

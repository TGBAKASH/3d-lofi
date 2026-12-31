import { D, Q64, integer, scale, type Numeric } from "./money.ts";
import { MAX_TICK, MIN_TICK, spot } from "./range.ts";

// Generate the 19 powers of sqrt(1.0001) for each direction. The protocol
// rounds the positive multiplications to Q96, the negative ones to Q64.
// Reference tests compare the result with the official Cetus SDK.
function factors(direction:1|-1) {
  const bits=direction===1?96n:64n;
  const unit=1n<<bits;
  const values=Array.from({length:19},(_,i)=>BigInt(new D("1.0001").pow(direction*2**(i-1)).mul(String(unit)).floor().toFixed()));
  return {bits,unit,values};
}
let up:ReturnType<typeof factors>|undefined,down:ReturnType<typeof factors>|undefined;
export function sqrtAtTick(tick:number):bigint {
  const n=integer(tick,MIN_TICK,MAX_TICK);
  if(n===0)return Q64;
  const {bits,unit,values}=n>0?(up??=factors(1)):(down??=factors(-1));
  let value=unit;
  for(let i=0;i<values.length;i++)if((Math.abs(n)&(1<<i))!==0)value=value*values[i]!>>bits;
  return value>>(bits-64n);
}
export function tickAtSqrt(value:bigint) {
  if(value<sqrtAtTick(MIN_TICK)||value>sqrtAtTick(MAX_TICK))throw Error("Price exceeds the supported tick range.");
  let a=MIN_TICK,b=MAX_TICK;
  while(a<b){
    const mid=Math.ceil((a+b)/2);
    if(sqrtAtTick(mid)<=value)a=mid;
    else b=mid-1;
  }
  return a;
}
export function sqrtAtPrice(price:Numeric,a:number,b:number) {
  const ratio=new D(price);
  if(!ratio.isFinite()||ratio.lte(0))throw Error("The pair price must be positive.");
  const raw=ratio.mul(scale(b)).div(scale(a)).sqrt().mul(Q64.toString());
  // A Q64.64 value converted to human price and back can be microscopically
  // below the original integer due to the final decimal digit of its square.
  const result=raw.minus(raw.round()).abs().lt("1e-50")?raw.round():raw.floor();
  if(result.lt(String(sqrtAtTick(MIN_TICK)))||result.gt(String(sqrtAtTick(MAX_TICK))))throw Error("Price exceeds the supported tick range.");
  return BigInt(result.toFixed());
}
export function alignRange(min:Numeric,max:Numeric,a:number,b:number,spacing:number) {
  integer(spacing,1,MAX_TICK);
  if(new D(min).gte(max))throw Error("The upper price must exceed the lower price.");
  const low=tickAtSqrt(sqrtAtPrice(min,a,b)),high=tickAtSqrt(sqrtAtPrice(max,a,b));
  const exact=spot(sqrtAtTick(high),a,b);
  const top=exact.gte(max)||exact.minus(max).abs().div(exact).lt("1e-63")?high:high+1;
  const lower=Math.floor(low/spacing)*spacing,upper=Math.ceil(top/spacing)*spacing;
  if(lower<MIN_TICK||upper>MAX_TICK||lower>=upper)throw Error("Choose bounds within the pool's usable ticks.");
  return {lower,upper};
}

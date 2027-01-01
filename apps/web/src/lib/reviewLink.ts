import { formatAmount } from "../../../../packages/policy/src/amounts.ts";
import { ACTIVE_NETWORK } from "./sui";
import { useCitadel } from "./store";

// Memory only. A handoff is an editable sentence, never a claim of authority.
export interface ReviewSeed {instruction:string;reference:string;sender?:string;maker?:string}
let seed:ReviewSeed|undefined;
let selected:string|undefined;
export const lastSelection=()=>selected;
export function rememberSelection(id?:string){selected=id;}
export const proposedReview=()=>seed;
export function clearSeed(){seed=undefined;}
export function reviewPayment(recipient:string,amount:string,reference="",sender?:string,maker?:string){
  const label = ACTIVE_NETWORK === "mainnet" ? "Mainnet" : "Testnet";
  seed={instruction:"Send "+formatAmount(amount,"SUI")+" SUI to "+recipient+" on "+label,reference,sender,maker};
  selected=undefined;
  useCitadel.setState({worldReview:null});
  window.location.hash="verify";
}

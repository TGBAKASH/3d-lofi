import type { Holding, Source } from "./model.ts";

export interface FeePreview {
  operation:"cetus-collect-fees";
  network:"testnet";
  owner:string;
  position:string;
  pool:string;
  fees:[Holding,Holding];
  gasMist:string;
  maximumGasMist:string;
  source:Source;
  expiresAt:number;
}

import { SUI, USDC } from "./money.ts";

// Mainnet identities. Symbols are metadata, never market join keys.
// Each DeepBook tuple is the pool ID, canonical coin type and mint decimals.
export const marginPools=[
  ["0x53041c6f86c4782aabbfc1d4fe234a6d37160310c7ee740c915f0a01b7127344",SUI,9],
  ["0xba473d9ae278f10af75c50a8fa341e9c6a1c087dc91a3f23e8048baf67d0754f",USDC,6],
  ["0x1d723c5cd113296868b55208f2ab5a905184950dd59c48eb7345607d6b5e6af7","0xdeeb7a4662eec9f2f3def03fb937a663dddaa2e215b8078a284d026b7946c270::deep::DEEP",6],
  ["0x38decd3dbb62bd4723144349bf57bc403b393aee86a51596846a824a1e0c2c01","0x356a26eb9e012a68958082340d4c4116e7f55615cf27affcff209cf0ae544f59::wal::WAL",9],
  ["0xbb990ca04a7743e6c0a25a7fb16f60fc6f6d8bf213624ff03a63f1bb04c3a12f","0x41d587e5336f1c86cad50d38a7136db99333bb9bda91cea4ba69115defeb1402::sui_usde::SUI_USDE",6],
  ["0x14dfbf54400e0b97e892349310d392bef6d187c2b6709d9b246b8f41c9a13de4","0x876a4b7bce8aeaef60464c11f4026903e9afacab79b9b142686158aa86560b50::xbtc::XBTC",8],
  ["0x78a0ddd02745d9b500fb7e9aae2ff8b665d974f00fd1f6060d59f4a8e891402c","0x44f838219cf67b058f3b37907b655f226153c18e33dfcd0da559a844fea9b1c1::usdsui::USDSUI",6],
] as const;

function reserve([pool,type,decimals]:typeof marginPools[number],symbol:string,index:number,id:string) {
  return {pool,type,decimals,symbol,index,id};
}
export const suilendMarket="0x84030d26d85eaa7035084a057f2f11f701b7e2e4eda87551becbc7c97505ece1";
export const suilendReserves=[
  reserve(marginPools[0],"SUI",0,"0x321d5e28d3a570882331b5f76b3bc9fd2650414d2264b8115606482e1fb76e97"),
  reserve(marginPools[1],"USDC",7,"0xd388bc079ea1f647f519fce10bcf72f028fad967b440371ebe0a554eae1c2c15"),
  reserve(marginPools[2],"DEEP",8,"0xdb9863c5adb5ecf0fc2c58c2f82fd37bc29b9710233f766ab7b55879fc2c6b1f"),
  reserve(marginPools[3],"WAL",28,"0x662ca4ab980201da2b6629aa98a9ae2dd1f58226d1eeabe55b834156487d01f5"),
  reserve(marginPools[4],"suiUSDe",43,"0xc0e90f7fd3f41f8da1aa9c183de5e00cfb6907e2dfe967001d4f0be47d3281f9"),
  reserve(marginPools[5],"xBTC",36,"0xf8cc1323a2b11266f8e18a1d8903c1f20b6360324a25c9a668ed60c13abb8198"),
  reserve(marginPools[6],"USDSUI",44,"0x668de21e7ba464f5b1f67c9b3569cf5843f2b0f3fdb577c3cb278ab63ae95605"),
] as const;

export function download(name:string,data:unknown) {
  const blob=new Blob([JSON.stringify(data,null,2)],{type:"application/json"});
  const url=URL.createObjectURL(blob);
  const a=document.createElement("a");
  a.href=url;
  a.download=name+".json";
  a.click();
  setTimeout(()=>URL.revokeObjectURL(url),1500);
}

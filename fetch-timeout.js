// A stalled fetch on a half-open mobile link must never leave the export button
// disabled on "Generating…" forever. One helper bounds every asset/template
// fetch and tags failures with the stage so callers can report them.
export async function fetchWithTimeout(url,ms=12000,stage='asset',options={},consume=null){
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),ms);
  try{
    const response=await fetch(url,{...options,signal:controller.signal});
    if(!response.ok) throw new Error(`HTTP ${response.status}`);
    // Consume the body while the timer is still armed: a response can send
    // headers and then stall mid-stream on a half-open mobile link.
    return consume ? await consume(response) : response;
  }catch(error){
    throw Object.assign(new Error(`${stage}: ${error?.message||'fetch failed'}`),
      {stage,url});
  }finally{
    clearTimeout(timer);
  }
}

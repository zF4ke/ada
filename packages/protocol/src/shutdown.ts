export const serverShutdownPolicy = { waitMs: 120_000, pollMs: 250, commandMs: 150_000 } as const;

/** Poll only the authenticated server's liveness; this never terminates a process. */
export async function waitForServerExit(alive: () => boolean,
  pause: (milliseconds:number)=>Promise<void> = milliseconds=>new Promise(resolve=>setTimeout(resolve,milliseconds)),
  waiting: ()=>void = ()=>{}) {
  for(let waited=0;waited<serverShutdownPolicy.waitMs;waited+=serverShutdownPolicy.pollMs){
    if(!alive())return true;
    await pause(serverShutdownPolicy.pollMs);
    if((waited+serverShutdownPolicy.pollMs)%10_000===0)waiting();
  }
  return !alive();
}

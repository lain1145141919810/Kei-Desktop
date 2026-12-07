// The native IPC has no withdrawal operation. A stale covered-reading request
// is reconciled to the latest native intent, without applying its stale reply UI.
export async function commitReadingNative({desired,set,isCurrent,latest,onReply}) {
    if(!isCurrent())return false;
    let reply=await set(desired);
    if(isCurrent()){onReply(reply);return true;}
    for(;;){
        const intent=latest();reply=await set(intent.value);
        if(latest().revision===intent.revision){onReply(reply);return false;}
    }
}

import type { SceneData } from "./model";
let mount: ((data:SceneData)=>void)|null=null;
let loading:Promise<void>|null=null;
let last:SceneData|null=null;
window.addEventListener("systemtwin:scene",(event)=>{
 last=(event as CustomEvent<SceneData>).detail;
 if(mount){mount(last);return;}
 if(!last.enabled||loading)return;
 loading=import("./workspace-mount").then(m=>{mount=m.renderWorkspaceScene;if(last)mount(last)}).catch(()=>{loading=null;const el=document.querySelector("#twin3d");if(el)el.textContent="3D viewer could not load. Switch back to 2D to continue."});
});

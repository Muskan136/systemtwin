import { createRoot, type Root } from "react-dom/client";
import { TwinScene } from "./TwinScene";
import type { SceneData } from "./model";
let root:Root|null=null;
export function renderWorkspaceScene(data:SceneData){
 const target=document.getElementById("twin3d");
 if(!target)return;
 if(!data.enabled){root?.unmount();root=null;return;}
 if(!root){target.textContent="";root=createRoot(target);}
 root.render(<TwinScene topology={data.topology} frame={data.frame} selected={data.selected} onSelect={id=>window.dispatchEvent(new CustomEvent("systemtwin:inspect",{detail:id}))} reduced={window.matchMedia("(prefers-reduced-motion: reduce)").matches} active/>);
}

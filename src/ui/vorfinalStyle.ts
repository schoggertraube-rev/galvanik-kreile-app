import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import type {PackageSwitchValues} from '@/modules/fundament/public';
import vorfinal from '@/ui/generated/vorfinalCss.json';
import styleBinding from '@/ui/generated/vorfinalStyle.json';

const legacy={enabled:false,dataUi:undefined} as const;
let legacyCss:string|undefined;

/** Already authorized DB projection only; no browser override or new permission. */
export function readRootStyle(status:string,switches?:Readonly<PackageSwitchValues>){
 if(status!=='authenticated')return {...legacy,href:styleBinding.legacyAsset};
 if(switches?.ui_v45===true)return {enabled:true,dataUi:'v45',css:vorfinal.css} as const;
 // Authorized offline pages still carry the same CSS without another request.
 legacyCss??=readFileSync(join(process.cwd(),'public',styleBinding.legacyAsset),'utf8');
 return {...legacy,css:legacyCss};
}

// @vitest-environment node
import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {expect,it} from 'vitest';
import {readRootStyle} from '@/ui/vorfinalStyle';
import {extractVorfinalStyles,extractVorfinalIcons,checkStyleArtifact,normalizeLegacyStylesheet} from '../../scripts/ui/import-vorfinal-style.mjs';
import binding from '@/ui/generated/vorfinalStyle.json';
import vorfinal from '@/ui/generated/vorfinalCss.json';
import {PACKAGE_SWITCHES,mapPackageSwitchRows} from '@/modules/fundament/public';

const flags=(enabled:boolean)=>mapPackageSwitchRows(PACKAGE_SWITCHES.map(({id})=>({id,enabled:id==='ui_v45'&&enabled,roles:null})));

it('uses the same server-resolved switch and leaves unauthenticated or absent flags on the old sheet',()=>{
 expect(readRootStyle('authenticated',flags(true))).toEqual({enabled:true,dataUi:'v45',css:vorfinal.css});
 for(const status of ['unauthenticated','error'])expect(readRootStyle(status,flags(true))).toEqual({enabled:false,dataUi:undefined,href:binding.legacyAsset});
 expect(readRootStyle('authenticated')).toMatchObject({enabled:false,dataUi:undefined,css:readFileSync('public'+binding.legacyAsset,'utf8')});
});
it('retains the exact generated style artifacts and rejects an altered palette',()=>{
 expect(()=>execFileSync(process.execPath,['scripts/ui/import-vorfinal-style.mjs','--check'])).not.toThrow();
 const css=vorfinal.css;
 expect(css).not.toContain('<script');
 expect(()=>checkStyleArtifact(css.replace('#f3f6f5','#000000'),binding.cssSha256)).toThrow('VORFINAL_STYLE_ARTIFACT_CHANGED');
});
it('copies all four source blocks without interpreting CSS or accepting incomplete input',()=>{
 const synthetic='<style>/* TEST synthetic */a{color:red}</style><style>b{}</style><style>c{}</style><style>d{}</style>';
 expect(extractVorfinalStyles(synthetic).css).toBe('/* TEST synthetic */a{color:red}\nb{}\nc{}\nd{}');
 expect(()=>extractVorfinalStyles('<style>/* TEST synthetic incomplete */</style>')).toThrow('VORFINAL_STYLE_SOURCE_INCOMPLETE');
});
it('serves and embeds the same stylesheet from the unchanged legacy design',()=>{
 const legacy=readRootStyle('authenticated',flags(false)).css;
 expect(legacy).toBe(readFileSync('public'+binding.legacyAsset,'utf8'));
 const legacySource=readFileSync('docs/project/endversion/ui/endversion_design.css','utf8');
 expect(()=>checkStyleArtifact(legacySource,binding.legacySha256)).not.toThrow();
 expect(legacy).toBe(normalizeLegacyStylesheet(legacySource));
 expect(vorfinal.css).not.toContain('</style');
 expect(legacy).not.toContain('</style');
});
it('ports static icon geometry through syntax only and rejects evaluated or duplicate geometry',()=>{
 expect(extractVorfinalIcons('const P={plus:"TEST synthetic geometry"}; P.lager="TEST synthetic storage geometry";')).toEqual({plus:'TEST synthetic geometry',lager:'TEST synthetic storage geometry'});
 expect(()=>extractVorfinalIcons('const P={plus:runFakeCode()};')).toThrow('VORFINAL_ICON_LITERAL_REQUIRED');
 expect(()=>extractVorfinalIcons('const P={plus:"TEST synthetic geometry"}; P.plus="TEST replacement";')).toThrow('VORFINAL_ICON_LITERAL_REQUIRED');
});

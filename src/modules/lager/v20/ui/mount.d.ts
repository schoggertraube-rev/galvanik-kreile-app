import type {LagerPort,Runtime,Entry,LagerHandle} from '../port';
export function mountLager(node:HTMLElement,port:LagerPort,runtime:Runtime,entry?:Entry):Promise<LagerHandle>;

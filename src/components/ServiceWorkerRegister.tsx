"use client";
import {reportProtocolClientError} from '@/modules/logging/public';


import { useEffect } from "react";
import {usePathname} from 'next/navigation';
import {clearUnmarkedPrivateCaches,warmScopedPrivateResponse} from '@/lib/offline/privateReadCache';

// One registration attempt per browser container, also across remounts/StrictMode.
const registrations = new WeakMap<ServiceWorkerContainer, Promise<ServiceWorkerRegistration>>();

const warmings=new Map<string,Promise<boolean>>();
export function ServiceWorkerRegister() {
  const pathname=usePathname();
  useEffect(()=>{
    let disposed=false;
    function warm(standChanged=false){
      if(disposed)return;
      const root=document.documentElement,scope=root.dataset.offlineScope,login=root.dataset.offlineLoginScope;
      if(root.dataset.authStatus!=='authenticated'||root.getAttribute('data-offline-24h')!=='enabled'||!scope||!login)return;
      const url=new URL(window.location.href),key=scope+':'+login+':'+url.href;
      const running=warmings.get(key);
      if(running){
        // The completed stand advances the cache generation. An earlier
        // request may still be writing for the previous generation.
        if(standChanged)void running.then(()=>warm(true));
        return;
      }
      const pending=warmScopedPrivateResponse(scope,login,url);warmings.set(key,pending);
      void pending.finally(()=>{if(warmings.get(key)===pending)warmings.delete(key);});
    }
    const refreshPrivatePage=()=>warm(true);
    window.addEventListener('kreile-device-stand-changed',refreshPrivatePage);
    warm();
    return ()=>{
      disposed=true;
      window.removeEventListener('kreile-device-stand-changed',refreshPrivatePage);
    };
  },[pathname]);
  useEffect(() => {
    void clearUnmarkedPrivateCaches().catch(()=>reportProtocolClientError('OFFLINE_START_CACHE_DELETE_FAILED'));
    if (typeof window !== "undefined" && "serviceWorker" in navigator) {
      const container = navigator.serviceWorker;
      if (registrations.has(container)) return;
      const attempt = container.register("/sw.js");
      registrations.set(container, attempt);
      attempt.then((registration) => {
          console.log("Service Worker registered with scope:", registration.scope);
        })
        .catch(()=> {
          registrations.delete(container);
          reportProtocolClientError('ACTION_REQUEST_FAILED');
        });
    }
  }, []);

  return null;
}

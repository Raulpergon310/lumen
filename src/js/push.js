// Web version: notices of new films and episodes, of the answer to your requests and of what friends
// recommend, for whoever says yes. The friends service
// (social/push.js) sends them and sw.js shows them, even with Lumen closed.
import { ctx } from './context.js';
import { h, button, toast } from './ui.js';
import { store, log } from './store.js';
import { IS_TV_APP } from './tv.js';
import { social, socialUrl } from './social.js';

const isWeb = () => !window.lumenHost && !IS_TV_APP && window.isSecureContext && /^https?:$/.test(location.protocol)
  && !document.documentElement.classList.contains('webos') && 'serviceWorker' in navigator;
const supported = () => isWeb() && 'PushManager' in window && 'Notification' in window;

// iPhone and iPad only allow notices for pages added to the home screen.
export const needsHomeScreen = () => isWeb() && !supported()
  && (/iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));

// Turned on here by the user who is signed in now.
const mine = () => !!ctx.api && store.get('pushUser') === ctx.api.userId;

export async function pushAvailable() {
  if (!supported() || !(await socialUrl())) return false;
  return social.pushKey().then((r) => !!r?.publicKey, () => false); // an older service can't
}

const registration = () => navigator.serviceWorker.getRegistration('./');

export async function pushIsOn() {
  if (!supported() || !mine() || Notification.permission !== 'granted') return false;
  return !!(await (await registration())?.pushManager.getSubscription());
}

async function subscribe(welcome) {
  const { publicKey } = await social.pushKey();
  await navigator.serviceWorker.register('sw.js');
  const reg = await navigator.serviceWorker.ready;
  const key = Uint8Array.from(atob(publicKey.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  let sub = await reg.pushManager.getSubscription();
  // Made for another server's key: that one doesn't work here.
  const old = sub?.options?.applicationServerKey;
  if (old && String(new Uint8Array(old)) !== String(key)) { await sub.unsubscribe(); sub = null; }
  sub ||= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  const { sent } = await social.pushOn(sub.toJSON(), welcome);
  // The first notice didn't get through: better to say so than to leave it on for nothing.
  if (sent === false) {
    await sub.unsubscribe();
    social.pushOff(sub.endpoint).catch(() => {});
    throw new Error('No se pudo entregar el aviso de prueba. Inténtalo otra vez dentro de un momento.');
  }
  store.set('pushUser', ctx.api.userId);
}

// Call it straight from a click: browsers only show the permission question then.
export async function enablePush() {
  const answer = await Notification.requestPermission();
  if (answer !== 'granted') {
    throw new Error(answer === 'denied'
      ? 'El navegador tiene bloqueados los avisos de esta página. Permítelos en el candado de la barra de direcciones.'
      : 'Sin tu permiso no puedo mandarte avisos.');
  }
  try {
    await subscribe(true);
  } catch (e) {
    log(`avisos: ${e.message}`);
    throw new Error(e.name === 'AbortError' || e.name === 'NotAllowedError' ? 'Este navegador no deja recibir avisos.' : e.message);
  }
}

export async function disablePush() {
  const sub = await (await registration())?.pushManager.getSubscription();
  store.set('pushUser', undefined);
  if (!sub) return;
  // Without the subscription nothing arrives, even if the service can't be told now.
  await sub.unsubscribe();
  await social.pushOff(sub.endpoint).catch((e) => log(`avisos: ${e.message}`));
}

// Signing out: this browser stops getting that user's notices. Never holds the sign-out for long.
export function forgetPush() {
  if (!supported() || !mine()) return Promise.resolve();
  return Promise.race([disablePush(), new Promise((r) => setTimeout(r, 3000))]);
}

let listening = false;

export async function initPush() {
  if (!supported()) return;
  if (!listening) {
    listening = true;
    // A notice was pressed with Lumen already open.
    navigator.serviceWorker.addEventListener('message', async (e) => {
      const to = e.data?.lumenOpen;
      if (typeof to !== 'string' || !/^#\/(home|requests|item\/[0-9a-f]+)$/i.test(to)) return;
      await ctx.player?.close?.({ refresh: false });
      location.hash = to;
    });
    navigator.serviceWorker.startMessages?.();
  }
  if (mine() && Notification.permission === 'granted') return subscribe(false); // browsers renew it now and then
  const asked = store.get('pushAsked', {});
  if (!ctx.api || asked[ctx.api.userId] || Notification.permission === 'denied' || !(await pushAvailable())) return;
  offer(() => store.set('pushAsked', { ...store.get('pushAsked', {}), [ctx.api?.userId]: true }));
}

// Asked once per user; afterwards it's in Ajustes → Avisos.
function offer(answered) {
  if (ctx.player || document.querySelector('.update-banner')) return; // next time
  const close = () => { answered(); banner.remove(); };
  const banner = h('div', { class: 'update-banner push-offer glass', role: 'dialog', 'aria-label': 'Avisos de novedades' },
    h('div', null, h('strong', null, '¿Te aviso cuando haya algo nuevo?'), h('div', { class: 'muted small' }, 'Películas y episodios nuevos, tus peticiones y lo que te recomienden. Puedes cambiarlo en Ajustes.')),
    button('Sí, avísame', {
      kind: 'primary',
      onclick: async () => {
        const done = enablePush();
        close();
        try {
          await done;
          toast('Avisos activados en este navegador');
        } catch (e) {
          toast(e.message, 'error');
        }
      },
    }),
    button('Ahora no', { onclick: close }));
  document.body.append(banner);
}

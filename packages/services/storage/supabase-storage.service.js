import { BACKEND_URL } from '../firebase/firebase.config.js';
import { auth } from '../firebase/firebase.init.js';

const PRIVATE_IMAGE_PREFIX = 'supabase-storage:';
const SIGNED_URL_CACHE_MS = 50 * 60 * 1000;
const signedUrlCache = new Map();

export function getSupabaseStoragePath(reference) {
  if (typeof reference !== 'string' || !reference.startsWith(PRIVATE_IMAGE_PREFIX)) return '';
  return reference.slice(PRIVATE_IMAGE_PREFIX.length);
}

async function getIdToken() {
  const token = await auth?.currentUser?.getIdToken();
  if (!token) throw new Error('Sua sessão expirou. Entre novamente para acessar as imagens.');
  return token;
}

async function postStorageRequest(endpoint, body) {
  const idToken = await getIdToken();
  const response = await fetch(`${BACKEND_URL}/api/storage/${endpoint}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${idToken}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(body)
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload.error || 'Não foi possível acessar o armazenamento de imagens.');
  }
  return payload;
}

export async function uploadPrivateImage(file, options) {
  const signed = await postStorageRequest('upload-url', options);
  const formData = new FormData();
  formData.append('cacheControl', '3600');
  formData.append('', file);
  const response = await fetch(signed.uploadUrl, {
    method: 'PUT',
    headers: {
      apikey: signed.publishableKey,
      'x-upsert': String(signed.upsert)
    },
    body: formData
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    throw new Error(payload.message || 'O Supabase não conseguiu salvar a imagem.');
  }

  signedUrlCache.delete(signed.path);
  return `${PRIVATE_IMAGE_PREFIX}${signed.path}`;
}

async function fetchSignedUrls(paths) {
  const payload = await postStorageRequest('read-urls', { objectPaths: paths });
  if (!payload.urls || typeof payload.urls !== 'object' ||
      paths.some(path => typeof payload.urls[path] !== 'string')) {
    throw new Error('O armazenamento não retornou links de imagem válidos.');
  }
  const expiresAt = Date.now() + SIGNED_URL_CACHE_MS;
  for (const [path, url] of Object.entries(payload.urls)) {
    signedUrlCache.set(path, { url, expiresAt });
  }
}

export async function hydratePrivateImages(root = document) {
  const images = [];
  const roots = Array.isArray(root) ? root : [root];
  roots.forEach(element => {
    if (element instanceof HTMLImageElement && element.dataset.privateStoragePath) images.push(element);
    if (typeof element.querySelectorAll === 'function') {
      images.push(...element.querySelectorAll('img[data-private-storage-path]'));
    }
  });
  const uniqueImages = [...new Set(images)];
  const paths = [...new Set(uniqueImages.map(image => image.dataset.privateStoragePath).filter(Boolean))];
  const missingPaths = paths.filter(path => {
    const cached = signedUrlCache.get(path);
    return !cached || cached.expiresAt <= Date.now();
  });

  for (let index = 0; index < missingPaths.length; index += 50) {
    await fetchSignedUrls(missingPaths.slice(index, index + 50));
  }

  uniqueImages.forEach(image => {
    const path = image.dataset.privateStoragePath;
    const signed = signedUrlCache.get(path);
    if (!signed || image.dataset.privateStoragePath !== path) return;
    if (image.dataset.privateStorageRetryBound !== 'true') {
      image.dataset.privateStorageRetryBound = 'true';
      image.addEventListener('error', () => {
        const currentPath = image.dataset.privateStoragePath;
        const current = signedUrlCache.get(currentPath);
        if (!current || image.src !== current.url) return;
        signedUrlCache.delete(currentPath);
        image.src = 'assets/images/lopes-logo-opt.png';
        hydratePrivateImages(image).catch(error => console.error('Erro ao renovar link privado da imagem:', error));
      }, { once: true });
    }
    image.src = signed.url;
    const link = image.closest('a[data-private-storage-path]');
    if (link) link.href = signed.url;
  });
}

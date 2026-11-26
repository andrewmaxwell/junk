// Keeps the evolving populations in IndexedDB so a reload picks up where it
// left off.

const openDb = () =>
  new Promise((resolve, reject) => {
    const request = indexedDB.open('creatures', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('state');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

const run = async (mode, action) => {
  try {
    const db = await openDb();
    return await new Promise((resolve, reject) => {
      const request = action(
        db.transaction('state', mode).objectStore('state'),
      );
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  } catch (error) {
    console.warn('storage unavailable', error);
  }
};

export const load = () => run('readonly', (store) => store.get('evolution'));
export const save = (value) =>
  run('readwrite', (store) => store.put(value, 'evolution'));
export const clear = () =>
  run('readwrite', (store) => store.delete('evolution'));

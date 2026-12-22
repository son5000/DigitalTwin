export function installViewerStorage(t) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const files = new Map(), held = new Set();
  const locks = {
    async request(name, options, callback) {
      if (held.has(name)) return callback(null);
      held.add(name);
      try { return await (callback ?? options)({ name }); }
      finally { held.delete(name); }
    },
  };
  const directory = {
    keys: () => files.keys(),
    async removeEntry(name) { files.delete(name); },
    async getFileHandle(name) {
      const parts = [];
      files.set(name, parts);
      return {
        async createWritable() {
          return { async write(chunk) { parts.push(chunk.slice()); }, async close() {}, async abort() {} };
        },
        async getFile() { return new Blob(parts); },
      };
    },
  };
  const storage = { async getDirectory() { return { getDirectoryHandle: async () => directory }; } };
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { storage, locks } });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, "navigator", previous);
    else delete globalThis.navigator;
  });
  return { files, held, storage };
}

const DIRECTORY = "digital-twin-viewer-tmp";
const ARCHIVE = /^scan-[0-9a-f-]{36}\.zip$/;
const lockName = (name) => `${DIRECTORY}/${name}`;

// An interrupted tab may never finish pagehide. Only remove files whose
// exclusive lock is free, even when two viewers open at the same time.
export async function removeAbandonedViewerFiles() {
  const { storage, locks } = globalThis.navigator ?? {};
  if (!storage?.getDirectory || !locks?.request) return;
  const directory = await (await storage.getDirectory()).getDirectoryHandle(DIRECTORY);
  for await (const name of directory.keys()) {
    if (!ARCHIVE.test(name)) continue;
    await locks.request(lockName(name), { ifAvailable: true }, async (lock) => {
      if (lock) await directory.removeEntry(name).catch(() => {});
    });
  }
}

// The lock outlives the writer: ZIP member slices still depend on this file
// while the viewer is rendering. Never reuse an archive across requests.
export async function openViewerArchiveFile() {
  try {
    const { storage, locks } = globalThis.navigator ?? {};
    if (!storage?.getDirectory || !locks?.request) return null;
    const directory = await (await storage.getDirectory()).getDirectoryHandle(DIRECTORY, { create: true });
    const name = `scan-${crypto.randomUUID()}.zip`;
    return await new Promise((resolve, reject) => {
      locks.request(lockName(name), async () => {
        let writer;
        try {
          const handle = await directory.getFileHandle(name, { create: true });
          writer = await handle.createWritable();
          await new Promise((release) => resolve({
            write: (bytes) => writer.write(bytes),
            async finish(type) {
              await writer.close();
              writer = null;
              const file = await handle.getFile();
              return file.slice(0, file.size, type);
            },
            release,
          }));
        } finally {
          if (writer) await writer.abort().catch(() => {});
          await directory.removeEntry(name).catch(() => {});
        }
      }).catch(reject);
    });
  } catch {
    // Unsupported API, denied storage or failed setup: no bytes consumed yet.
    return null;
  }
}

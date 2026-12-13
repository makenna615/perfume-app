import { Readable } from "node:stream";

/**
 * In-memory stand-in for @vercel/blob (put / get / del), so photo code can be tested without
 * network access or a storage token. Records what was written so tests can inspect the bytes.
 */
export class FakeBlobStore {
  readonly files = new Map<string, { data: Buffer; contentType?: string; access?: string }>();
  readonly deleted: string[] = [];
  failPuts = false;
  private counter = 0;

  reset() {
    this.files.clear();
    this.deleted.length = 0;
    this.failPuts = false;
    this.counter = 0;
  }

  put = async (pathname: string, body: Buffer, options: { access?: string; contentType?: string; addRandomSuffix?: boolean }) => {
    if (this.failPuts) {
      const error = new Error("Simulated storage outage");
      error.name = "BlobServiceNotAvailable";
      throw error;
    }
    const finalPath = options.addRandomSuffix ? pathname.replace(/(\.\w+)$/, `-r${++this.counter}$1`) : pathname;
    this.files.set(finalPath, { data: Buffer.from(body), contentType: options.contentType, access: options.access });
    return { pathname: finalPath, url: `https://blob.test/${finalPath}` };
  };

  get = async (pathname: string) => {
    const file = this.files.get(pathname);
    if (!file) return null;
    return { statusCode: 200, stream: Readable.toWeb(Readable.from([file.data])) as ReadableStream<Uint8Array> };
  };

  del = async (pathname: string | string[]) => {
    for (const p of Array.isArray(pathname) ? pathname : [pathname]) {
      this.deleted.push(p);
      this.files.delete(p);
    }
  };
}

export const blobStore = new FakeBlobStore();

/** Module shape for vi.mock("@vercel/blob", ...). Looked up per call, so vi.spyOn(blobStore, ...) works. */
export const blobModule = {
  put: (...args: Parameters<FakeBlobStore["put"]>) => blobStore.put(...args),
  get: (...args: Parameters<FakeBlobStore["get"]>) => blobStore.get(...args),
  del: (...args: Parameters<FakeBlobStore["del"]>) => blobStore.del(...args),
};

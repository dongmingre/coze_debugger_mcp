declare module "archiver" {
  import type { Writable } from "node:stream";

  interface ArchiverInstance {
    on(event: "error", listener: (error: Error) => void): ArchiverInstance;
    pipe(destination: Writable): Writable;
    directory(source: string, destination: string | false): ArchiverInstance;
    finalize(): Promise<void>;
  }

  interface ArchiverOptions {
    zlib?: {
      level?: number;
    };
  }

  export default function archiver(format: string, options?: ArchiverOptions): ArchiverInstance;
}

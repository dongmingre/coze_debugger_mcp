import archiver from "archiver";
import fs from "fs-extra";
import path from "node:path";

export async function zipDirectory(sourceDir: string, targetZip: string): Promise<void> {
  await fs.ensureDir(path.dirname(targetZip));

  await new Promise<void>((resolve, reject) => {
    const output = fs.createWriteStream(targetZip);
    const archive = archiver("zip", { zlib: { level: 9 } });

    output.on("close", () => resolve());
    archive.on("error", (error: Error) => reject(error));
    archive.pipe(output);
    archive.directory(sourceDir, path.basename(sourceDir));
    archive.finalize().catch(reject);
  });
}

import fs from "fs-extra";

export async function writePrettyJson(filePath: string, data: unknown): Promise<void> {
  await fs.outputFile(filePath, `${JSON.stringify(data, null, 2)}\n`, "utf8");
}

export async function readJsonFile<T>(filePath: string): Promise<T> {
  return fs.readJson(filePath) as Promise<T>;
}

export async function writeJsonLines(filePath: string, rows: unknown[]): Promise<void> {
  const content = rows.map((row) => JSON.stringify(row)).join("\n");
  await fs.outputFile(filePath, content ? `${content}\n` : "", "utf8");
}

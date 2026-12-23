import type { SourceAdapter, SupportedPlatform } from "./types";
import { YupooAdapter } from "./yupoo";
import { FindQcAdapter } from "./findqc";

const registry: Record<SupportedPlatform, SourceAdapter> = {
  yupoo: new YupooAdapter(),
  findqc: new FindQcAdapter(),
};

export function getSourceAdapter(platform: string): SourceAdapter {
  if (platform === "yupoo" || platform === "findqc") {
    return registry[platform];
  }
  throw new Error(`Unsupported supplier platform: ${platform}`);
}

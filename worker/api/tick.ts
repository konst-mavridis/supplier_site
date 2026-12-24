import dns from "node:dns";
import type { IncomingMessage, ServerResponse } from "node:http";
import { handleTickRequest } from "../src/http-handler";

dns.setDefaultResultOrder("ipv4first");

export const config = {
  maxDuration: 60,
};

export default async function handler(
  req: IncomingMessage,
  res: ServerResponse
) {
  await handleTickRequest(req, res);
}

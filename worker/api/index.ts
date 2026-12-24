import type { IncomingMessage, ServerResponse } from "node:http";
import { handleHealthRequest } from "../src/http-handler";

export default function handler(req: IncomingMessage, res: ServerResponse) {
  handleHealthRequest(req, res);
}

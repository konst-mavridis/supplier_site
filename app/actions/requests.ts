"use server";

import { createClient } from "@supabase/supabase-js";
import { headers } from "next/headers";
import { notifyNewProductRequest } from "../lib/discord";
import { hashClientIdentifier, validateGuestRequestInput } from "../lib/validation";

export interface SubmitRequestActionState {
  status: "idle" | "success" | "error";
  message?: string;
  requestId?: string;
}

function createAnonRpcClient() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
    }
  );
}

export async function submitGuestProductRequest(
  _prevState: SubmitRequestActionState,
  formData: FormData
): Promise<SubmitRequestActionState> {
  const honeypot = String(formData.get("company_website") ?? "");
  const productId = String(formData.get("product_id") ?? "");
  const productTitle = String(formData.get("product_title") ?? "").trim();
  const productSlug = String(formData.get("product_slug") ?? "").trim();
  const requesterName = String(formData.get("requester_name") ?? "");
  const contactMethod = String(formData.get("contact_method") ?? "");
  const contactValue = String(formData.get("contact_value") ?? "");
  const note = String(formData.get("note") ?? "");

  const validation = validateGuestRequestInput({
    productId,
    requesterName,
    contactMethod,
    contactValue,
    note,
    honeypot,
  });

  if (!validation.ok) {
    // Return fake success on honeypot hit so bots don't adapt
    if (validation.code === "spam_detected") {
      return {
        status: "success",
        message: "Thank you. Your link request has been received.",
      };
    }
    return {
      status: "error",
      message: validation.message,
    };
  }

  const hdrs = await headers();
  const forwardedFor = hdrs.get("x-forwarded-for")?.split(",")[0]?.trim();
  const realIp = hdrs.get("x-real-ip")?.trim();
  const userAgent = hdrs.get("user-agent") ?? "unknown-ua";
  const clientIp = forwardedFor || realIp || "local-visitor";

  const hashSalt =
    process.env.REQUEST_RATE_LIMIT_SALT?.trim() || "supplierhub-rate-salt-v1";
  const ipHash = hashClientIdentifier(clientIp, hashSalt);
  const uaHash = hashClientIdentifier(userAgent, hashSalt);

  const supabase = createAnonRpcClient();
  const { data, error } = await supabase.rpc("submit_product_request", {
    p_product_id: validation.data.productId,
    p_requester_name: validation.data.requesterName,
    p_contact_method: validation.data.contactMethod,
    p_contact_value: validation.data.contactValue,
    p_note: validation.data.note,
    p_ip_hash: ipHash,
    p_user_agent_hash: uaHash,
  });

  if (error) {
    console.error("[ProductRequest] RPC failed:", error.message);
    return {
      status: "error",
      message: "Unable to submit request right now. Please try again shortly.",
    };
  }

  const payload = (data ?? {}) as {
    ok?: boolean;
    code?: string;
    request_id?: string;
  };

  if (!payload.ok) {
    switch (payload.code) {
      case "rate_limited":
        return {
          status: "error",
          message:
            "Too many requests from your connection. Please wait 15 minutes before submitting again.",
        };
      case "duplicate_request":
        return {
          status: "error",
          message:
            "You already have an active request for this item. Our team will reach out shortly.",
        };
      case "product_not_found":
        return {
          status: "error",
          message: "This product is no longer available for requests.",
        };
      case "invalid_email":
        return {
          status: "error",
          message: "Please enter a valid email address.",
        };
      default:
        return {
          status: "error",
          message: "Please double-check your details and try again.",
        };
    }
  }

  const requestId = payload.request_id ?? "";

  // Fire Discord notification without failing the visitor's saved request if Discord is unreachable
  await notifyNewProductRequest({
    requestId,
    productTitle: productTitle || "Catalog Product",
    productSlug: productSlug || "",
    requesterName: validation.data.requesterName,
    contactMethod: validation.data.contactMethod,
    contactValue: validation.data.contactValue,
    hasNote: Boolean(validation.data.note),
  });

  return {
    status: "success",
    requestId: requestId.slice(0, 8),
    message:
      "Request submitted. Our sourcing team will send the verified product link to your selected contact channel.",
  };
}

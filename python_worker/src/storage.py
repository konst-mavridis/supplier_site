from __future__ import annotations

import hashlib
import io
from dataclasses import dataclass
from typing import TYPE_CHECKING

import boto3
from botocore.config import Config as BotoConfig
from PIL import Image, ImageOps

if TYPE_CHECKING:
    from .config import WorkerConfig
    from .supabase_api import SupabaseServiceClient


@dataclass(frozen=True)
class OptimizedImage:
    data: bytes
    extension: str
    content_type: str
    width: int
    height: int
    content_hash: str
    byte_size: int


def optimize_image_bytes(
    raw_bytes: bytes,
    convert_to_webp: bool = True,
    max_width: int = 1000,
    webp_quality: int = 82,
) -> OptimizedImage:
    """Validates image binary, fixes EXIF orientation, resizes, and encodes clean WebP."""
    with Image.open(io.BytesIO(raw_bytes)) as opened:
        img = ImageOps.exif_transpose(opened)

        if not convert_to_webp:
            rgb = img.convert("RGB")
            out = io.BytesIO()
            rgb.save(out, format="JPEG", quality=85, optimize=True)
            payload = out.getvalue()
            digest = hashlib.sha256(payload).hexdigest()
            return OptimizedImage(
                data=payload,
                extension="jpg",
                content_type="image/jpeg",
                width=rgb.width,
                height=rgb.height,
                content_hash=digest,
                byte_size=len(payload),
            )

        # Composite transparent images over clean white before RGB WebP conversion
        if img.mode in ("RGBA", "LA") or (img.mode == "P" and "transparency" in img.info):
            rgba = img.convert("RGBA")
            white_bg = Image.new("RGBA", rgba.size, (255, 255, 255, 255))
            img = Image.alpha_composite(white_bg, rgba).convert("RGB")
        elif img.mode != "RGB":
            img = img.convert("RGB")

        if img.width > max_width:
            ratio = max_width / float(img.width)
            new_height = max(1, int(round(img.height * ratio)))
            img = img.resize((max_width, new_height), Image.Resampling.LANCZOS)

        out = io.BytesIO()
        img.save(out, format="WEBP", quality=webp_quality, method=6)
        payload = out.getvalue()
        digest = hashlib.sha256(payload).hexdigest()

        return OptimizedImage(
            data=payload,
            extension="webp",
            content_type="image/webp",
            width=img.width,
            height=img.height,
            content_hash=digest,
            byte_size=len(payload),
        )


def build_confidential_object_key(product_id: str, content_hash: str, index: int, extension: str) -> str:
    """Builds a predictable, anonymized storage key with zero Yupoo album_id or seller names."""
    return f"products/{product_id}/{content_hash[:24]}_{index}.{extension}"


class HybridImageStorage:
    """Uploads optimized WebP images to Cloudflare R2 (primary) or Supabase Storage (fallback)."""

    def __init__(self, cfg: WorkerConfig, supabase_client: SupabaseServiceClient | None = None) -> None:
        self._cfg = cfg
        self._supabase = supabase_client
        self._r2_client = None

        if cfg.is_r2_configured:
            self._r2_client = boto3.client(
                "s3",
                endpoint_url=f"https://{cfg.r2_account_id}.r2.cloudflarestorage.com",
                aws_access_key_id=cfg.r2_access_key_id,
                aws_secret_access_key=cfg.r2_secret_access_key,
                config=BotoConfig(
                    signature_version="s3v4",
                    retries={"max_attempts": 3, "mode": "standard"},
                ),
                region_name="auto",
            )

    def upload_optimized_image(
        self,
        product_id: str,
        index: int,
        optimized: OptimizedImage,
    ) -> tuple[str, str]:
        """Returns (storage_bucket, storage_path_or_public_r2_url)."""
        object_key = build_confidential_object_key(
            product_id=product_id,
            content_hash=optimized.content_hash,
            index=index,
            extension=optimized.extension,
        )

        if self._r2_client is not None:
            self._r2_client.put_object(
                Bucket=self._cfg.r2_bucket_name,
                Key=object_key,
                Body=optimized.data,
                ContentType=optimized.content_type,
                CacheControl="public, max-age=31536000, immutable",
            )
            public_url = f"{self._cfg.r2_public_base_url}/{object_key}"
            return ("cloudflare-r2", public_url)

        if self._supabase is None:
            raise RuntimeError("Neither Cloudflare R2 nor Supabase Storage client is available.")

        self._supabase.upload_storage_object(
            bucket="product-images",
            object_path=object_key,
            data=optimized.data,
            content_type=optimized.content_type,
        )
        return ("product-images", object_key)

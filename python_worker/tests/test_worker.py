from __future__ import annotations

import os
import sys
import unittest

# Ensure python_worker/ is importable as root package
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from src.ai_cleaner import detect_non_product_rules
from src.config import load_config
from src.sanitizer import (
    extract_price_cny,
    extract_purchase_links,
    is_forbidden_supplier_url,
    sanitize_public_description,
    sanitize_public_title,
    slugify_clean,
    unwrap_yupoo_external_link,
)


class TestPythonWorkerSanitizerAndConfig(unittest.TestCase):
    def test_price_extraction_supports_all_yupoo_formats(self) -> None:
        self.assertEqual(extract_price_cny("【P180】Heavyweight Hoodie"), 180.0)
        self.assertEqual(extract_price_cny("Cotton Jacket ¥265.50"), 265.5)
        self.assertEqual(extract_price_cny("Wool Sweater 320¥"), 320.0)
        self.assertEqual(extract_price_cny("CNY 150 Technical Pants"), 150.0)
        self.assertIsNone(extract_price_cny("Plain Cotton Tee Size L"))

    def test_unwraps_yupoo_external_redirect_and_extracts_purchase_links(self) -> None:
        wrapped = (
            "https://firerep.x.yupoo.com/external?url="
            "https%253A%252F%252Fweidian.com%252Fitem.html%253FitemID%253D7234567890"
        )
        unwrapped = unwrap_yupoo_external_link(wrapped)
        self.assertEqual(unwrapped, "https://weidian.com/item.html?itemID=7234567890")

        links = extract_purchase_links(
            "Order: https://item.taobao.com/item.htm?id=998877\nSize S-XL",
            anchor_hrefs=[wrapped],
        )
        self.assertEqual(
            links,
            [
                "https://item.taobao.com/item.htm?id=998877",
                "https://weidian.com/item.html?itemID=7234567890",
            ],
        )

    def test_scrubs_all_supplier_yupoo_weidian_traces_from_public_fields(self) -> None:
        raw_title = "【P240】Firerep Washed Boxy Tee Yupoo Exclusive"
        raw_desc = (
            "W2C: https://weidian.com/item.html?itemID=723456\n"
            "Taobao link: https://item.taobao.com/item.htm?id=111\n"
            "320gsm combed cotton\n"
            "Relaxed boxy fit"
        )

        clean_title = sanitize_public_title(raw_title, "245110598", ["Firerep", "fire-0001"])
        clean_desc = sanitize_public_description(raw_desc, ["Firerep", "fire-0001"])

        self.assertEqual(clean_title, "Washed Boxy Tee Exclusive")
        self.assertNotRegex(clean_title.lower(), r"firerep|yupoo|weidian|taobao|p240|http")

        self.assertIsNotNone(clean_desc)
        assert clean_desc is not None
        self.assertIn("320gsm combed cotton", clean_desc)
        self.assertNotRegex(clean_desc.lower(), r"firerep|yupoo|weidian|taobao|w2c|http")

    def test_forbidden_url_guard_blocks_suppliers_and_allows_r2(self) -> None:
        self.assertTrue(is_forbidden_supplier_url("https://photo.yupoo.com/firerep/a/big.jpg"))
        self.assertTrue(is_forbidden_supplier_url("https://weidian.com/item.html?itemID=1"))
        self.assertFalse(is_forbidden_supplier_url("https://pub-1234.r2.dev/products/uuid/0.webp"))

    def test_deterministic_clean_slug_and_config_defaults(self) -> None:
        slug = slugify_clean("Heavyweight Cotton Hoodie", "sup-1:https://a.x.yupoo.com/albums/1?uid=1")
        self.assertTrue(slug.startswith("heavyweight-cotton-hoodie-"))

        cfg = load_config()
        self.assertIn(cfg.imported_product_status, ("published", "draft"))
        self.assertGreaterEqual(cfg.webp_max_width, 200)

    def test_discord_and_contact_albums_are_detected_as_non_products(self) -> None:
        self.assertTrue(detect_non_product_rules("Join our Discord Server!", "discord.gg/abc123")[0])
        self.assertTrue(detect_non_product_rules("Contact Us - WhatsApp & WeChat", "+86 123456789")[0])
        self.assertTrue(detect_non_product_rules("How to Order / Payment Guide", "")[0])
        self.assertFalse(detect_non_product_rules("Heavyweight Cotton Zip Hoodie", "480gsm French terry")[0])


if __name__ == "__main__":
    unittest.main()

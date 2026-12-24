import requests
from bs4 import BeautifulSoup

album_url = "https://firerep.x.yupoo.com/albums/253603037?uid=1"
headers = {
    "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36",
    "Referer": "https://x.yupoo.com/"
}

res = requests.get(album_url, headers=headers, timeout=15)
soup = BeautifulSoup(res.text, "html.parser")

# Τίτλος προϊόντος
title_el = soup.select_one(".showalbumheader__gallerytitle span")
title = title_el.get_text(strip=True) if title_el else ""

# Περιγραφή (όπου συνήθως κρύβεται το Weidian/Taobao link)
desc_el = soup.select_one(".showalbumheader__gallerysubtitle")
description = desc_el.get_text(" ", strip=True) if desc_el else ""

# Φωτογραφίες σε πλήρη ανάλυση
image_urls = []
for img in soup.select(".showalbum__children img"):
    src = img.get("data-origin-src") or img.get("src")
    if src:
        if src.startswith("//"):
            src = "https:" + src
        image_urls.append(src)

print("Title:", title)
print("Description:", description)
print("Images:", len(image_urls))

# Παράδειγμα κατεβάσματος της 1ης εικόνας (με το απαραίτητο Referer)
if image_urls:
    img_data = requests.get(image_urls[0], headers=headers, timeout=15).content
    with open("product_0.jpg", "wb") as f:
        f.write(img_data)
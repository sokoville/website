const WORKER_URL = "https://earthupload.matthewbogen06.workers.dev/";

const statusP = document.getElementById("status");
const gallery = document.getElementById("gallery");
const filterBar = document.getElementById("filter_bar")
const selectFont = document.getElementById("font_select");
const nameInput = document.getElementById("name_input")

try {nameInput.value = localStorage.getItem("nickname") || "";} catch (err) {}

const uploadPanes = {image: document.getElementById("image_upload"), text: document.getElementById("text_upload")};
const uploadModeButtons = {image: document.getElementById("image_mode_button"), text: document.getElementById("text_mode_button")};
const lightbox = {
    main: document.getElementById("lightbox"),
    img: document.getElementById("lightbox_image"),
    prev: document.getElementById("lightbox_previous"),
    next: document.getElementById("lightbox_next"),
    close: document.getElementById("lightbox_close"),
};

const MAX_TEXT_BYTES = 1400; // keep in sync with worker.

const FONT_OPTIONS = {
    times: '"Times New Roman", Times, serif',
    sans: 'Arial, Helvetica, sans-serif',
    cursive: '"Apple Chancery", cursive',
    monospace: 'monospace',
};

let mode = "image";
let image_urls = [];
let all_entries = [];
let filter_name = "";
let lightbox_index = -1;
let lightbox_return_focus = null;
let webpSupported;

// compression settings.
const LONGEST_EDGE = 2000;
const QUALITY = 0.82;

async function canEncodeWebp() {
    if (webpSupported === undefined) {
        const canvas = new OffscreenCanvas(1, 1);
        canvas.getContext("2d");
        const probe = await canvas.convertToBlob({ type: "image/webp" });
        webpSupported = probe.type === "image/webp";
    }
    return webpSupported;
}

async function compress(file) {
    if (file.type === "image/gif") return file;

    let outType = "image/webp";
    if (!(await canEncodeWebp())) outType = file.type === "image/png" ? "image/png" : "image/jpeg";

    const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    const scale = Math.min(1, LONGEST_EDGE / Math.max(bitmap.width, bitmap.height));
    const canvas = new OffscreenCanvas(Math.round(bitmap.width * scale), Math.round(bitmap.height * scale));
    const ctx = canvas.getContext("2d");
    if (outType === "image/jpeg") {
        ctx.fillStyle = "#fff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();

    const blob = await canvas.convertToBlob({ type: outType, quality: QUALITY });

    // if the re-encoded version is larger then discard it.
    return blob.size < file.size ? blob : file;
}

function setMode(next) {
    mode = next;
    for (const m of ["image", "text"]) {
        uploadPanes[m].hidden = m !== next;
        uploadModeButtons[m].classList.toggle("active", m === next);
        uploadModeButtons[m].setAttribute("aria-pressed", m === next);
    }
    statusP.innerText = "";
}

function showLightbox(i) {
    lightbox_index = i;
    lightbox.img.src = image_urls[i];
    lightbox.prev.style.visibility = i > 0 ? "visible" : "hidden";
    lightbox.next.style.visibility = i < image_urls.length - 1 ? "visible" : "hidden";
    for (const j of [i - 1, i + 1]) {
        if (image_urls[j]) new Image().src = image_urls[j];
    }
}

function openLightbox(i, from_element) {
    lightbox_return_focus = from_element;
    lightbox.main.hidden = false;
    document.body.style.overflow = "hidden";
    showLightbox(i);
    lightbox.close.focus();
}

function closeLightbox() {
    lightbox.main.hidden = true;
    lightbox.img.removeAttribute("src");
    document.body.style.overflow = "";
    lightbox_index = -1;
    if (lightbox_return_focus) lightbox_return_focus.focus();
}

function stepLightbox(delta) {
    const j = lightbox_index + delta;
    if (j >= 0 && j < image_urls.length) showLightbox(j);
}


document.addEventListener("keydown", (e) => {
    if (lightbox.main.hidden) return;
    if (e.key === "Escape") closeLightbox();
    else if (e.key === "ArrowLeft") stepLightbox(-1);
    else if (e.key === "ArrowRight") stepLightbox(1);
    else if (e.key === "Tab") {
        // keep keyboard focus inside the pop-up while it is open
        const stops = [lightbox.close, lightbox.prev, lightbox.next].filter((b) => b.style.visibility !== "hidden");
        const at = stops.indexOf(document.activeElement);
        e.preventDefault();
        stops[(at + (e.shiftKey ? stops.length - 1 : 1)) % stops.length].focus();
    }
});

// swipe left/right on touch screens
let touchX = 0, touchY = 0;
lightbox.main.addEventListener("touchstart", (e) => {
    touchX = e.changedTouches[0].clientX;
    touchY = e.changedTouches[0].clientY;
}, { passive: true });
lightbox.main.addEventListener("touchend", (e) => {
    const dx = e.changedTouches[0].clientX - touchX;
    const dy = e.changedTouches[0].clientY - touchY;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) stepLightbox(dx < 0 ? 1 : -1);
}, { passive: true });

function imageTile(url) {
    const index = image_urls.push(url) - 1;

    // Still a real link, so middle-click / ctrl-click opens the file in a new tab
    const link = document.createElement("a");
    link.href = url;
    link.target = "_blank";
    link.rel = "noopener";
    link.addEventListener("click", (e) => {
        if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        openLightbox(index, link);
    });

    const img = document.createElement("img");
    img.src = thumbUrl(url);
    img.alt = "";
    img.loading = "lazy";
    img.addEventListener("error", () => { img.src = url; }, { once: true });

    link.appendChild(img);
    return link;
}

function renderText(el, text) {
    const re = /(?<!\S)#[\p{L}\p{N}_]+/gu;
    let last = 0, m;
    while ((m = re.exec(text)) !== null) {
        if (m.index > last) el.append(text.slice(last, m.index));
        const span = document.createElement("span");
        span.className = "hashtag";
        span.textContent = m[0];
        el.append(span);
        last = re.lastIndex;
    }
    if (last < text.length) el.append(text.slice(last));
}

function textCard(text, font) {
    const card = document.createElement("div");
    card.className = "text_card";
    // unknown or missing font (older posts) falls back to Times
    card.style.fontFamily = FONT_OPTIONS[font] || FONT_OPTIONS.times;

    const body = document.createElement("div");
    body.className = "text_body";
    renderText(body, text);
    card.appendChild(body);

    const toggle = () => {
        if (!card.classList.contains("clipped")) return;
        const open = card.classList.toggle("open");
        card.setAttribute("aria-expanded", open);
        card.closest(".post").classList.toggle("open", open);
    };
    card.addEventListener("click", toggle);
    card.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            toggle();
        }
    });
    return card;
}

function makePost(element, name) {
    const post = document.createElement("div");
    post.className = "post";
    post.appendChild(element);

    if (typeof name === "string" && name) {
        const byline = document.createElement("div");
        byline.className = "byline"

        const button = document.createElement("button");
        button.type = "button";
        button.className = "byline_name";
        button.textContent = "via " + name;
        byline.title = "Filter to posts by " + name;
        button.addEventListener("click", () => setFilter(name));

        byline.appendChild(button);
        post.appendChild(byline);
    }
    return post;
}

// Mark cards whose text doesn't fit, so only those fade out and expand.
function markClipped() {
    for (const card of gallery.querySelectorAll(".text_card:not(.open)")) {
        const body = card.querySelector(".text_body");
        const clipped = body.scrollHeight > body.clientHeight + 1;
        card.classList.toggle("clipped", clipped);
        if (clipped) {
            card.tabIndex = 0;
            card.setAttribute("role", "button");
            card.setAttribute("aria-expanded", "false");
            card.title = "Click to expand";
        } else {
            card.removeAttribute("tabindex");
            card.removeAttribute("role");
            card.removeAttribute("aria-expanded");
            card.removeAttribute("title");
        }
    }
}

let resizeTimer;
window.addEventListener("resize", () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(markClipped, 150);
});

function thumbUrl(url) {
    try {
        const u = new URL(url);
        if (u.protocol !== "https:" && u.protocol !== "http:") return url;
        return u.origin + "/cdn-cgi/image/width=600,height=600,fit=cover,quality=80,format=auto" + u.pathname;
    } catch (err) {
        return url;
    }
}

function filterFromUrl() {
    const m = location.hash.match(/^#by=(.+)$/);
    try { return m ? decodeURIComponent(m[1]) : ""; } catch (err) { return ""; }
}

function setFilter(name) {
    filter_name = name;
    history.replaceState(null, "", name ? "#by=" + encodeURIComponent(name) : location.pathname + location.search);
    renderGallery();
    window.scrollTo(0, 0);
    statusP.innerText = "";
}

function renderGallery() {
    gallery.replaceChildren();
    image_urls = [];

    const wanted = filter_name.toLowerCase();
    const shown = all_entries.filter((e) =>
        !wanted || (typeof e === "object" && typeof e.name === "string" && e.name.toLowerCase() === wanted));

    filterBar.hidden = !filter_name;
    if (filter_name) {
        const who = document.createElement("em");
        who.textContent = filter_name;
        const clear = document.createElement("button");
        clear.type = "button";
        clear.textContent = "show all posts instead?";
        clear.addEventListener("click", () => setFilter(""));
        filterBar.replaceChildren("Showing only posts by ", who, ", ", clear);
        statusP.innerText = "";
    }

    if (!shown.length) {
        gallery.textContent = all_entries.length ? "No posts by that name." : "Nothing here yet...";
        return;
    }

    for (const entry of shown.slice().reverse()) {
        if (typeof entry === "string") {
            gallery.appendChild(makePost(imageTile(entry)));
        } else if (entry.type === "text") {
            gallery.appendChild(makePost(textCard(entry.text, entry.font), entry.name));
        } else if (entry.type === "image") {
            gallery.appendChild(makePost(imageTile(entry.url), entry.name));
        }
    }
    markClipped();
}

async function loadGallery() {
    try {
        const res = await fetch(WORKER_URL + "images.json", { cache: "no-store" });
        all_entries = await res.json();
        filter_name = filterFromUrl();
        renderGallery();
    } catch (err) {
        gallery.textContent = "Couldn't load the gallery.";
    }
}

async function upload() {
    const fileInput = document.getElementById("file_input");
    const textInput = document.getElementById("text_input");
    const files = mode === "image" ? fileInput.files : [];
    const text = mode === "text" ? textInput.value.trim() : "";
    const pass = document.getElementById("pass").value;

    if (mode === "image" && !files.length) {
        statusP.innerText = "Choose a photo to upload first.";
        return;
    }
    if (mode === "text" && !text) {
        statusP.innerText = "Write something first.";
        return;
    }
    if (text && new TextEncoder().encode(text).length > MAX_TEXT_BYTES) {
        alert("You've written too much (the limit is approx. " + MAX_TEXT_BYTES + " characters.)\nI'd recommend breaking it into multiple posts.");
        return;
    }
    if (!pass) {
        statusP.innerText = "Enter the password first.";
        return;
    }

    try {
        const formData = new FormData();
        const name = nameInput.value.trim();
        if (name) formData.append("name", name);
        if (text) {
            formData.append("text", text);
            formData.append("font", selectFont.value);
        }
        let n = 0;
        for (const file of files) {
            n++;
            statusP.innerText = "Compressing " + n + " of " + files.length + "...";
            const small = await compress(file);
            formData.append("file", small, "image");
        }
        formData.append("password", pass);

        statusP.innerText = "Uploading...";

        const response = await fetch(WORKER_URL, { method: "POST", body: formData });
        const result = await response.json();

        if (result.success) {
            statusP.innerText = "Upload successful! (" + result.count + " post" + (result.count === 1 ? "" : "s") + ")";
            try {localStorage.setItem("nickname", name);} catch (err) {}
            if (mode === "image") fileInput.value = "";
            else textInput.value = "";
            loadGallery();
        } else {
            statusP.innerText = "Upload failed: " + (result.error || "unknown error");
        }
    } catch (err) {
        statusP.innerText = "Upload failed?";
    }
}

if (window.location.pathname == "/world/subscribe.html") {
    print("HEllo;");
    const subscribe_form = document.getElementById("subscribe_form");
    subscribe_form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const status = document.getElementById("subscribe_status");
    const data = new FormData();
    data.append("email", document.getElementById("subscribe_email").value);
    data.append("website", document.getElementById("subscribe_website").value);
    status.textContent = "...";
    try {
        const response = await fetch(WORKER_URL + "subscribe", { method: "POST", body: data });
        const result = await response.json();
        status.textContent = result.success ? "Check your inbox to confirm." : result.error;
    } catch (error) {
        status.textContent = "Couldn't reach the server.";
    }
    });
} else {
    lightbox.close.addEventListener("click", closeLightbox);
    lightbox.prev.addEventListener("click", () => stepLightbox(-1));
    lightbox.next.addEventListener("click", () => stepLightbox(1));
    lightbox.main.addEventListener("click", (e) => { if (e.target === lightbox.main) closeLightbox(); }); // close from click outside of lightbox.

    uploadModeButtons.image.addEventListener("click", () => setMode("image"));
    uploadModeButtons.text.addEventListener("click", () => {
        setMode("text");
        document.getElementById("text_input").focus();
    });

    selectFont.addEventListener("change", () => {
        document.getElementById("text_input").style.fontFamily = FONT_OPTIONS[selectFont.value];
    });

    document.getElementById("upload_button").addEventListener("click", async () => upload());

    loadGallery();
};
/*!
 * La Forge — module de réservation intégrable.
 * <div data-laforge-booking></div>
 * <script src="https://VOTRE-SERVEUR/embed.js" async></script>
 * Options sur le <div> : data-primary="#1F4E4A" data-radius="12px" data-title="Réserver"
 */
(function () {
  if (window.__laforgeBooking) {
    window.__laforgeBooking.mount();
    return;
  }

  var script = document.currentScript;
  if (!script || !script.src) return;
  var bookingOrigin = new URL(script.src).origin;
  var frames = [];

  function mount() {
    var targets = document.querySelectorAll("[data-laforge-booking]");
    for (var i = 0; i < targets.length; i++) {
      var target = targets[i];
      if (target.querySelector("iframe[data-laforge-booking-frame]")) continue;

      var url = new URL("/embed", bookingOrigin);
      url.searchParams.set("return", window.location.href);
      ["primary", "radius", "title"].forEach(function (name) {
        var value = target.getAttribute("data-" + name);
        if (value) url.searchParams.set(name, value);
      });

      var iframe = document.createElement("iframe");
      iframe.src = url.toString();
      iframe.title = target.getAttribute("data-title") || "Réservation";
      iframe.setAttribute("data-laforge-booking-frame", "");
      iframe.setAttribute("loading", "lazy");
      iframe.style.cssText = "display:block;width:100%;height:640px;border:0;background:transparent;";
      target.appendChild(iframe);
      frames.push(iframe);
    }
  }

  window.addEventListener("message", function (event) {
    if (event.origin !== bookingOrigin || !event.data || typeof event.data !== "object") return;
    var frame = null;
    for (var i = 0; i < frames.length; i++) {
      if (frames[i].contentWindow === event.source) frame = frames[i];
    }
    if (!frame) return;

    if (event.data.type === "laforge-booking:resize" && typeof event.data.height === "number") {
      frame.style.height = Math.max(200, Math.min(event.data.height, 5000)) + "px";
    }
    if (event.data.type === "laforge-booking:checkout" && typeof event.data.url === "string") {
      try {
        var checkout = new URL(event.data.url);
        if (checkout.protocol === "https:" && checkout.hostname === "checkout.stripe.com") {
          window.location.assign(checkout.toString());
        }
      } catch (_error) {
        /* lien invalide : ignoré */
      }
    }
  });

  window.__laforgeBooking = { mount: mount };
  mount();

  // Sites Next.js / Astro : la page change sans rechargement, on surveille les nouveaux blocs.
  new MutationObserver(function () {
    frames = frames.filter(function (frame) {
      return document.contains(frame);
    });
    mount();
  }).observe(document.documentElement, { childList: true, subtree: true });
})();

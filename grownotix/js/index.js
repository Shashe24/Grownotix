document.getElementById("year").textContent = new Date().getFullYear();

// Generate real QR into #heroQr
(function generateHeroQR() {
  const target = document.getElementById("heroQr");
  if (!target || typeof qrcode !== "function") return;
  try {
    const qr = qrcode(0, "M");
    qr.addData("https://grownotix.com/qr/demo");
    qr.make();
    const img = new Image();
    img.alt = "QR code linking to the Grownotix demo menu";
    img.width = 240; img.height = 240;
    img.src = qr.createDataURL(8, 8);
    target.appendChild(img);
  } catch (e) {
    // Fallback: simple text so layout doesn't break
    target.textContent = "QR";
  }
})();

const menuToggle = document.getElementById("menuToggle");
const navLinks = document.getElementById("navLinks");

menuToggle.addEventListener("click", () => {
  const isOpen = navLinks.classList.toggle("open");
  menuToggle.setAttribute("aria-expanded", String(isOpen));
  menuToggle.setAttribute("aria-label", isOpen ? "Close navigation" : "Open navigation");
  menuToggle.textContent = isOpen ? "✕" : "☰";
});

navLinks.querySelectorAll("a").forEach(link => {
  link.addEventListener("click", () => {
    navLinks.classList.remove("open");
    menuToggle.setAttribute("aria-expanded", "false");
    menuToggle.setAttribute("aria-label", "Open navigation");
    menuToggle.textContent = "☰";
  });
});

const revealObserver = new IntersectionObserver((entries, observer) => {
  entries.forEach(entry => {
    if (entry.isIntersecting) {
      entry.target.classList.add("visible");
      observer.unobserve(entry.target);
    }
  });
}, { threshold: 0.12 });

document.querySelectorAll(".reveal").forEach(element => revealObserver.observe(element));

// Contact form: validates, then opens mail client honestly
document.getElementById("contactForm").addEventListener("submit", event => {
  event.preventDefault();
  const form = event.currentTarget;
  const status = document.getElementById("formStatus");

  if (!form.reportValidity()) {
    status.className = "form-status show error";
    status.textContent = "Please fill in all required fields with valid details.";
    return;
  }

  const name = document.getElementById("name").value.trim();
  const email = document.getElementById("email").value.trim();
  const subject = document.getElementById("subject").value.trim();
  const message = document.getElementById("message").value.trim();
  const body = `Name: ${name}\nEmail: ${email}\n\n${message}`;
  const mailto = `mailto:hello@grownotix.com?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;

  status.className = "form-status show info";
  status.textContent = "Your email app should open with the message prepared. Please send it there to complete the enquiry.";
  window.location.href = mailto;
});

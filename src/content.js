// All site text and the project list. Start editing here.
// url — the site shown in the iframe. Note: many sites forbid embedding (X-Frame-Options / CSP frame-ancestors);
// for your own projects this is configured on their server.
// wip: true — the site isn't ready: the painting is covered with a curtain and an "Under restoration" sign, clicks do nothing.
// shot — screenshot of the site's home page: shown on the painting and as the poster while the iframe loads
//        (seamless transition). Refresh with tools: see README. image — fallback artwork.

export const site = {
  galleryName: 'PROJECT GALLERY',
  hintGallery: 'WASD / arrows — move · mouse — look · Space — jump · Q — release mouse / close project',
  hintGalleryTouch: 'Joystick — move · swipe — look · ⤒ — jump',
  lookPrompt: 'Click to look around',
};

export const projects = [
  { id: 'paper-magic', title: 'Paper Magic', desc: 'Scroll film about pop-up book engineering', url: 'https://hp.kizilov.net/', image: 'media/paintings/p1.webp', shot: 'media/shots/paper-magic.webp' },
  { id: 'dashboard', wip: true, title: 'Analytics Dashboard', desc: 'Real-time charts and reports', url: 'demo.html?p=dashboard', image: 'media/paintings/p2.webp', shot: 'media/shots/dashboard.webp' },
  { id: 'app', wip: true, title: 'Mobile App', desc: 'Delivery ordering PWA', url: 'demo.html?p=app', image: 'media/paintings/p3.webp', shot: 'media/shots/app.webp' },
  { id: 'game', wip: true, title: 'Browser Game', desc: 'WebGL platformer', url: 'demo.html?p=game', image: 'media/paintings/p4.webp', shot: 'media/shots/game.webp' },
  { id: 'landing', wip: true, title: 'Promo Landing', desc: 'Scroll-driven animation', url: 'demo.html?p=landing', image: 'media/paintings/p5.webp', shot: 'media/shots/landing.webp' },
  { id: 'about', wip: true, title: 'About Me', desc: 'Who painted this gallery', url: 'about.html', image: 'media/paintings/p6.webp', shot: 'media/shots/about.webp' },
];

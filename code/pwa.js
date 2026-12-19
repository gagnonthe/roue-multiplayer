// Enregistrement du service worker + bouton d'installation.
(function () {
  if ('serviceWorker' in navigator) {
    // Quand une nouvelle version prend le contrôle, on recharge une fois
    // pour ne jamais rester coincé sur une ancienne page.
    const hadController = !!navigator.serviceWorker.controller;
    let reloading = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController || reloading) return;
      reloading = true;
      window.location.reload();
    });
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('sw.js')
        .then((registration) => registration.update())
        .catch(() => {});
    });
  }

  const isStandalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
  if (isStandalone) return;

  let deferredPrompt = null;

  function showInstallButton(label, onClick) {
    if (document.getElementById('installAppBtn')) return;
    const btn = document.createElement('button');
    btn.id = 'installAppBtn';
    btn.type = 'button';
    btn.className = 'install-app-btn';
    btn.textContent = label;
    btn.addEventListener('click', onClick);
    document.body.append(btn);
  }

  // Android / Chrome : vraie invite d'installation.
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferredPrompt = event;
    showInstallButton('Installer l\'app', async () => {
      if (!deferredPrompt) return;
      deferredPrompt.prompt();
      await deferredPrompt.userChoice.catch(() => {});
      deferredPrompt = null;
      document.getElementById('installAppBtn')?.remove();
    });
  });

  window.addEventListener('appinstalled', () => {
    document.getElementById('installAppBtn')?.remove();
  });

  // iPhone / iPad : pas d'invite automatique, on guide vers Partager.
  const isIOS = /iphone|ipad|ipod/i.test(window.navigator.userAgent);
  if (isIOS) {
    showInstallButton('Ajouter à l\'écran d\'accueil', () => {
      alert('Dans Safari : touche le bouton Partager (le carré avec une flèche), puis « Sur l\'écran d\'accueil ».');
    });
  }
})();

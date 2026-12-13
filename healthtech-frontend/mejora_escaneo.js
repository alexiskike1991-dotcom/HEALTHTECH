// HealthTech TACO - escaneo de recetas mas rapido y estable:
//  1) reduce la foto antes de enviarla (mucho menos peso = sube rapido y la IA responde antes),
//  2) si el servidor esta "despertando" o la conexion se corta, reintenta solo en vez de decir "sin internet",
//  3) mantiene despierto al servidor mientras la pagina esta abierta.
(function () {
  'use strict';
  var originalFetch = window.fetch.bind(window);
  var LADO_MAX = 1600, CALIDAD = 0.82;

  function reducir(file) {
    return new Promise(function (ok) {
      try {
        if (!file || !/^image\//.test(file.type || '') || file.size < 300 * 1024) return ok(file);
        var url = URL.createObjectURL(file), im = new Image();
        im.onload = function () {
          try {
            var w = im.naturalWidth, h = im.naturalHeight, s = Math.min(1, LADO_MAX / Math.max(w, h));
            var c = document.createElement('canvas');
            c.width = Math.round(w * s); c.height = Math.round(h * s);
            c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
            c.toBlob(function (b) {
              URL.revokeObjectURL(url);
              if (b && b.size < file.size) ok(new File([b], (file.name || 'receta').replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg' }));
              else ok(file);
            }, 'image/jpeg', CALIDAD);
          } catch (e) { ok(file); }
        };
        im.onerror = function () { URL.revokeObjectURL(url); ok(file); };
        im.src = url;
      } catch (e) { ok(file); }
    });
  }

  function aviso(t) {
    var m = document.getElementById('mensajeReceta');
    if (m) m.textContent = t;
  }

  window.fetch = async function (input, init) {
    var u = (typeof input === 'string' ? input : (input && input.url) || '').split('?')[0];
    if (init && String(init.method || '').toUpperCase() === 'POST' && /\/recetas\/analizar\/?$/.test(u) && init.body instanceof FormData) {
      var f = init.body.get('imagen');
      if (f && f.size) {
        aviso('Preparando la foto...');
        var nf = await reducir(f);
        var fd = new FormData();
        init.body.forEach(function (v, k) { if (k !== 'imagen') fd.append(k, v); });
        fd.append('imagen', nf, nf.name || 'receta.jpg');
        init = Object.assign({}, init, { body: fd });
        aviso('Analizando imagen con IA...');
      }
      var intento = 0;
      for (;;) {
        try { return await originalFetch(input, init); }
        catch (e) {
          intento++;
          if (intento > 3) throw e;
          aviso('El servidor se esta despertando, reintentando (' + intento + ' de 3)...');
          await new Promise(function (r) { setTimeout(r, 5000); });
        }
      }
    }
    return originalFetch(input, init);
  };

  // Mantener despierto al servidor (el plan gratis se duerme tras unos minutos sin uso).
  function despertar() {
    try {
      if (typeof API === 'undefined' || document.hidden) return;
      originalFetch(API + '/', { method: 'GET', cache: 'no-store' }).catch(function () {});
    } catch (e) {}
  }
  despertar();
  setInterval(despertar, 8 * 60 * 1000);
  document.addEventListener('visibilitychange', function () { if (!document.hidden) despertar(); });
})();

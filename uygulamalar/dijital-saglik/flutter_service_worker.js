'use strict';
const MANIFEST = 'flutter-app-manifest';
const TEMP = 'flutter-temp-cache';
const CACHE_NAME = 'flutter-app-cache';

const RESOURCES = {"assets/AssetManifest.bin": "66914a4dd31f25cdb4c72230552f641b",
"assets/AssetManifest.bin.json": "9c9395566a4d2b4f01d5f2c6414bfd0c",
"assets/assets/anatomy/female_back_muscle.jpg": "c0d99da00531bd9ea77f53dbb927e06d",
"assets/assets/anatomy/female_back_skeleton.jpg": "44c45dade3e2c8ad9ce964b7d76553f7",
"assets/assets/anatomy/female_back_skin.jpg": "2e8a3f8d8353f7b3e553774b60dff23b",
"assets/assets/anatomy/female_front_muscle.jpg": "6a6716cdc138cf5c7b81293edb84e207",
"assets/assets/anatomy/female_front_skeleton.jpg": "7b9cc9d953ab6ea58fb8cfa044099ca2",
"assets/assets/anatomy/female_front_skin.jpg": "9a378db64b09ec99624288e10f7273b7",
"assets/assets/anatomy/male_back_muscle.jpg": "17b0ab63a9c0bc7382a984c117f43b58",
"assets/assets/anatomy/male_back_skeleton.jpg": "3154a21f7670e74cb16959f6428d130a",
"assets/assets/anatomy/male_back_skin.jpg": "4bb8c3717549bde31b411b61abb63630",
"assets/assets/anatomy/male_front_muscle.jpg": "d3c1cf1af705781cec916b4c87efe02b",
"assets/assets/anatomy/male_front_skeleton.jpg": "d62d124a7dffbef41a18ea1cb57da49b",
"assets/assets/anatomy/male_front_skin.jpg": "aed89e7a59f2b79c85fa81089da9f2d1",
"assets/assets/app_logo.png": "b585f356c269c9e6460e48fbc855710b",
"assets/assets/exercises/bodyweight_squat.jpg": "7c5e19de9a65a596b45703d64b69aed3",
"assets/assets/exercises/brisk_walking.jpg": "bd6cae9664449b037f3ee37d906db62a",
"assets/assets/exercises/chair_balance.jpg": "ea7d039bcd7fe1f9e96f279ed8c455be",
"assets/assets/exercises/healthy_plate.jpg": "5dfb39232b3a4b7c76f7d33dc9fdfa4c",
"assets/assets/exercises/jump_rope_cardio.jpg": "d73f5f85b01b1ea48c2d70f21dc3b0ae",
"assets/assets/exercises/midlife_park_walk.jpg": "974868d1d9416410c3dcf14e1365486f",
"assets/assets/exercises/midlife_shoulder_stretch.jpg": "cec3ab91391179ec0b1a1bc56219409e",
"assets/assets/exercises/midlife_wall_pushup.jpg": "dd2751c44195fa74d778d78642746c1d",
"assets/assets/exercises/senior_safe_walk.jpg": "06df017217f19e0b5b376082481867c2",
"assets/assets/exercises/senior_seated_stretch.jpg": "4f7a86f2246b9f7eea69f1fc4ce458f6",
"assets/assets/exercises/stretching_mobility.jpg": "2d91bd85e64fa8e2038e681fd18c1143",
"assets/assets/exercises/teen_jogging.jpg": "1df947b43751bce1b903d5a8f3cc651c",
"assets/assets/exercises/teen_plank.jpg": "52dea6819b752414cb7943ed74c31e64",
"assets/assets/exercises/tufeksiz_1_govde_cevirme.jpg": "e621560df84cd059309dda0d50c5c33d",
"assets/assets/exercises/tufeksiz_2_capraz_egilme.jpg": "f2bfa17c74f53dd24f6ef884b7f8e80b",
"assets/assets/exercises/tufeksiz_3_sicrama_alkis.jpg": "d5254610f7cdb7283d116366b84eebcd",
"assets/assets/exercises/tufeksiz_4_geriye_bukme.jpg": "f81a3c6ed06e85675ddaf20a80c7a4da",
"assets/assets/exercises/tufeksiz_5_yana_bukme.jpg": "a593da26870d966c9bb62443a39e4b33",
"assets/assets/exercises/tufeksiz_6_capraz_ayak_egilme.jpg": "b1782a3cf66ecc5f1a1ff400b43ad1b5",
"assets/assets/exercises/tufeksiz_7_yana_hamle.jpg": "74c59b0c11856a694b45122aaf64ae1b",
"assets/assets/exercises/tufeksiz_8_askeri_sinav.jpg": "de68a5aa06450a1473626cff6cc2fa29",
"assets/assets/exercises/tufeksiz_9_comelme_uzanma.jpg": "8287d2a5166765a90183e09721e1f548",
"assets/assets/first_aid/bleeding_pressure.jpg": "c4e08d29ce83b0e209527d4a079fd40a",
"assets/assets/first_aid/burn_cool_water.jpg": "bd3ee2b3e2543a65779e205553fbba74",
"assets/assets/first_aid/choking_infant.jpg": "0976aca4e8d291d921351e7fb9e9c861",
"assets/assets/first_aid/cpr_adult.jpg": "919fccfdaa8d10e2b60ffbed1265c6fb",
"assets/assets/first_aid/cpr_infant.jpg": "2456bb0028f12a650eaa2b476cf45d42",
"assets/assets/first_aid/heimlich_adult.jpg": "e87cff5f19c8105af4d85f9b4be4b664",
"assets/assets/first_aid/nosebleed_lean.jpg": "9667a86604648b510b696168f4dd144b",
"assets/assets/first_aid/recovery_position.jpg": "1780a8459599be115a672555e50af861",
"assets/assets/models/female_body.mesh.gz": "1201bca54ff256b8b1f5baea19844c4e",
"assets/assets/models/male_body.mesh.gz": "3a863d5d6cf704986e0a5b57d4db35f5",
"assets/FontManifest.json": "dc3d03800ccca4601324923c0b1d6d57",
"assets/fonts/MaterialIcons-Regular.otf": "dce6ff83bb57ad9424dbe729f598270c",
"assets/NOTICES": "394aef689c52e20c3e5bcbc51f846469",
"assets/packages/cupertino_icons/assets/CupertinoIcons.ttf": "33b7d9392238c04c131b6ce224e13711",
"assets/packages/flutter_local_notifications_web/web/notifications_service_worker.js": "087634de8a8c1c49d00bcd212bf7feb4",
"assets/shaders/ink_sparkle.frag": "ecc85a2e95f5e9f53123dcaf8cb9b6ce",
"assets/shaders/stretch_effect.frag": "40d68efbbf360632f614c731219e95f0",
"canvaskit/canvaskit.js": "8331fe38e66b3a898c4f37648aaf7ee2",
"canvaskit/canvaskit.js.symbols": "a3c9f77715b642d0437d9c275caba91e",
"canvaskit/canvaskit.wasm": "9b6a7830bf26959b200594729d73538e",
"canvaskit/chromium/canvaskit.js": "a80c765aaa8af8645c9fb1aae53f9abf",
"canvaskit/chromium/canvaskit.js.symbols": "e2d09f0e434bc118bf67dae526737d07",
"canvaskit/chromium/canvaskit.wasm": "a726e3f75a84fcdf495a15817c63a35d",
"canvaskit/skwasm.js": "8060d46e9a4901ca9991edd3a26be4f0",
"canvaskit/skwasm.js.symbols": "3a4aadf4e8141f284bd524976b1d6bdc",
"canvaskit/skwasm.wasm": "7e5f3afdd3b0747a1fd4517cea239898",
"canvaskit/skwasm_heavy.js": "740d43a6b8240ef9e23eed8c48840da4",
"canvaskit/skwasm_heavy.js.symbols": "0755b4fb399918388d71b59ad390b055",
"canvaskit/skwasm_heavy.wasm": "b0be7910760d205ea4e011458df6ee01",
"favicon.png": "85a7761b446797f93df18f5cc9e03820",
"flutter.js": "24bc71911b75b5f8135c949e27a2984e",
"flutter_bootstrap.js": "ad17e8f3fc30f67e417289de4736358a",
"icons/Icon-192.png": "9c96eddcb152e7939967b5bd6e4210d9",
"icons/Icon-512.png": "9c941457da4e12ac2d77aa77bc11f181",
"icons/Icon-maskable-192.png": "9c96eddcb152e7939967b5bd6e4210d9",
"icons/Icon-maskable-512.png": "9c941457da4e12ac2d77aa77bc11f181",
"index.html": "50cf6e9d326564aa348d42c080268008",
"/": "50cf6e9d326564aa348d42c080268008",
"main.dart.js": "18d1bd7350e40dbc439f3e31016a435a",
"manifest.json": "33aa394a54c94c25463c6951c55c44b2",
"version.json": "41a8073d77b9778f03eb620abf3400c6"};
// The application shell files that are downloaded before a service worker can
// start.
const CORE = ["main.dart.js",
"index.html",
"flutter_bootstrap.js",
"assets/AssetManifest.bin.json",
"assets/FontManifest.json"];

// During install, the TEMP cache is populated with the application shell files.
self.addEventListener("install", (event) => {
  self.skipWaiting();
  return event.waitUntil(
    caches.open(TEMP).then((cache) => {
      return cache.addAll(
        CORE.map((value) => new Request(value, {'cache': 'reload'})));
    })
  );
});
// During activate, the cache is populated with the temp files downloaded in
// install. If this service worker is upgrading from one with a saved
// MANIFEST, then use this to retain unchanged resource files.
self.addEventListener("activate", function(event) {
  return event.waitUntil(async function() {
    try {
      var contentCache = await caches.open(CACHE_NAME);
      var tempCache = await caches.open(TEMP);
      var manifestCache = await caches.open(MANIFEST);
      var manifest = await manifestCache.match('manifest');
      // When there is no prior manifest, clear the entire cache.
      if (!manifest) {
        await caches.delete(CACHE_NAME);
        contentCache = await caches.open(CACHE_NAME);
        for (var request of await tempCache.keys()) {
          var response = await tempCache.match(request);
          await contentCache.put(request, response);
        }
        await caches.delete(TEMP);
        // Save the manifest to make future upgrades efficient.
        await manifestCache.put('manifest', new Response(JSON.stringify(RESOURCES)));
        // Claim client to enable caching on first launch
        self.clients.claim();
        return;
      }
      var oldManifest = await manifest.json();
      var origin = self.location.origin;
      for (var request of await contentCache.keys()) {
        var key = request.url.substring(origin.length + 1);
        if (key == "") {
          key = "/";
        }
        // If a resource from the old manifest is not in the new cache, or if
        // the MD5 sum has changed, delete it. Otherwise the resource is left
        // in the cache and can be reused by the new service worker.
        if (!RESOURCES[key] || RESOURCES[key] != oldManifest[key]) {
          await contentCache.delete(request);
        }
      }
      // Populate the cache with the app shell TEMP files, potentially overwriting
      // cache files preserved above.
      for (var request of await tempCache.keys()) {
        var response = await tempCache.match(request);
        await contentCache.put(request, response);
      }
      await caches.delete(TEMP);
      // Save the manifest to make future upgrades efficient.
      await manifestCache.put('manifest', new Response(JSON.stringify(RESOURCES)));
      // Claim client to enable caching on first launch
      self.clients.claim();
      return;
    } catch (err) {
      // On an unhandled exception the state of the cache cannot be guaranteed.
      console.error('Failed to upgrade service worker: ' + err);
      await caches.delete(CACHE_NAME);
      await caches.delete(TEMP);
      await caches.delete(MANIFEST);
    }
  }());
});
// The fetch handler redirects requests for RESOURCE files to the service
// worker cache.
self.addEventListener("fetch", (event) => {
  if (event.request.method !== 'GET') {
    return;
  }
  var origin = self.location.origin;
  var key = event.request.url.substring(origin.length + 1);
  // Redirect URLs to the index.html
  if (key.indexOf('?v=') != -1) {
    key = key.split('?v=')[0];
  }
  if (event.request.url == origin || event.request.url.startsWith(origin + '/#') || key == '') {
    key = '/';
  }
  // If the URL is not the RESOURCE list then return to signal that the
  // browser should take over.
  if (!RESOURCES[key]) {
    return;
  }
  // If the URL is the index.html, perform an online-first request.
  if (key == '/') {
    return onlineFirst(event);
  }
  event.respondWith(caches.open(CACHE_NAME)
    .then((cache) =>  {
      return cache.match(event.request).then((response) => {
        // Either respond with the cached resource, or perform a fetch and
        // lazily populate the cache only if the resource was successfully fetched.
        return response || fetch(event.request).then((response) => {
          if (response && Boolean(response.ok)) {
            cache.put(event.request, response.clone());
          }
          return response;
        });
      })
    })
  );
});
self.addEventListener('message', (event) => {
  // SkipWaiting can be used to immediately activate a waiting service worker.
  // This will also require a page refresh triggered by the main worker.
  if (event.data === 'skipWaiting') {
    self.skipWaiting();
    return;
  }
  if (event.data === 'downloadOffline') {
    downloadOffline();
    return;
  }
});
// Download offline will check the RESOURCES for all files not in the cache
// and populate them.
async function downloadOffline() {
  var resources = [];
  var contentCache = await caches.open(CACHE_NAME);
  var currentContent = {};
  for (var request of await contentCache.keys()) {
    var key = request.url.substring(origin.length + 1);
    if (key == "") {
      key = "/";
    }
    currentContent[key] = true;
  }
  for (var resourceKey of Object.keys(RESOURCES)) {
    if (!currentContent[resourceKey]) {
      resources.push(resourceKey);
    }
  }
  return contentCache.addAll(resources);
}
// Attempt to download the resource online before falling back to
// the offline cache.
function onlineFirst(event) {
  return event.respondWith(
    fetch(event.request).then((response) => {
      return caches.open(CACHE_NAME).then((cache) => {
        cache.put(event.request, response.clone());
        return response;
      });
    }).catch((error) => {
      return caches.open(CACHE_NAME).then((cache) => {
        return cache.match(event.request).then((response) => {
          if (response != null) {
            return response;
          }
          throw error;
        });
      });
    })
  );
}

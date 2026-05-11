// ==================== APP CONTROLLER ====================

const controller = {
  // === STATE ===
  sites: {},
  edges: [],
  inventory: [],
  damagePoints: [],

  // === MAP STATE ===
  map: null,
  currentRouteLayer: null,
  debugLayer: null,
  hoverLayer: null,
  interactionLayers: [],
  currentRouteCoords: [],

  // === AUTH ===
  systemPass: localStorage.getItem("sys_pass") || "123",
  currentUser: null,
  dbConnected: false,
  subscriptions: {},

  // === ORS API TOKEN ===
  ORS_TOKEN:
    "eyJvcmciOiI1YjNjZTM1OTc4NTExMTAwMDFjZjYyNDgiLCJpZCI6ImY3NjcyNGIxYjE4ODRhODA5ZDUxMmNiNzM3MDFkNjk5IiwiaCI6Im11cm11cjY0In0=",

  // ============================================================
  // INITIALIZATION
  // ============================================================
  async init() {
    console.log("▶️ Starting SIM Logistik Bencana Sumut...");

    // Check for remembered session
    const savedRole = localStorage.getItem("current_role");
    if (savedRole) {
      this.currentUser = { role: savedRole };
    }

    await this.testDatabaseConnection();
    await this.loadPersistentData();

    this.initMap();
    this.renderAll();
    this.setupRealtimeSubscriptions();
    this.hideLoading();

    if (savedRole) {
      this.applyPermissions(savedRole);
    }

    console.log("[APP] Application ready");
  },

  initMap() {
    if (this.map) return;
    this.map = L.map("map", {
      zoomControl: true,
      attributionControl: true,
    }).setView([3.59, 98.67], 8);

    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: "© OpenStreetMap | SIM Logistik Sumut",
      maxZoom: 18,
    }).addTo(this.map);

    this.debugLayer = L.layerGroup().addTo(this.map);
  },

  // ============================================================
  // DATABASE
  // ============================================================
  async testDatabaseConnection() {
    try {
      const client = window.SupabaseConfig?.client;
      if (!client) throw new Error("No client");
      const { error } = await client
        .from("refugee_sites")
        .select("site_id")
        .limit(1);
      if (error) throw error;
      this.dbConnected = true;
      this.updateDbStatus(true, "Terhubung");
    } catch (err) {
      this.dbConnected = false;
      this.updateDbStatus(false, "Offline");
    }
  },

  updateDbStatus(connected, message) {
    const badges = document.querySelectorAll(".db-status-badge");
    badges.forEach((el) => {
      el.textContent = `● ${message}`;
      el.className = `db-status-badge ${connected ? "status-online" : "status-offline"}`;
    });
  },

  showLoading(msg = "Memuat data...") {
    const el = document.getElementById("loading-overlay");
    const txt = document.getElementById("loading-text");
    if (el) el.classList.remove("hidden");
    if (txt && msg) txt.textContent = msg;
  },

  hideLoading() {
    const el = document.getElementById("loading-overlay");
    if (el) setTimeout(() => el.classList.add("hidden"), 600);
  },

  // ============================================================
  // DATA LOADING
  // ============================================================
  async loadPersistentData() {
    const client = window.SupabaseConfig?.client;

    if (!client || !this.dbConnected) {
      this.loadFromLocalStorage();
      return;
    }

    try {
      const [sitesRes, edgesRes, invRes, damageRes] = await Promise.all([
        client.from("refugee_sites").select("*"),
        client.from("road_edges").select("*").eq("is_active", true),
        client.from("inventory").select("*"),
        client.from("damage_points").select("*").eq("is_active", true),
      ]);

      if (sitesRes.error) throw sitesRes.error;

      // Sites
      this.sites = {};
      (sitesRes.data || []).forEach((row) => {
        this.sites[row.site_id] = new RefugeeSite(
          row.site_id,
          row.site_name,
          row.latitude,
          row.longitude,
          row.capacity,
        );
      });
      if (!this.sites["MDN"]) {
        this.sites["MDN"] = new RefugeeSite(
          "MDN",
          "Gudang Utama Medan",
          3.595,
          98.672,
          0,
        );
      }

      // Edges
      this.edges = (edgesRes.data || []).map(
        (e) =>
          new RoadEdge(
            e.source_node,
            e.target_node,
            parseFloat(e.distance_km),
            parseFloat(e.risk_factor) || 1,
          ),
      );
      if (this.edges.length === 0) {
        this.edges = this._getDefaultEdges();
        this._addIntermediateNodes();
      }

      // Inventory
      this.inventory = (invRes.data || []).map(
        (i) =>
          new Inventory(
            i.item_id,
            i.item_name,
            i.current_stock,
            i.unit,
            i.site_id,
          ),
      );

      // Damage points
      this.damagePoints = (damageRes.data || []).map(
        (d) =>
          new DamagePoint(
            d.id,
            d.street_name,
            d.latitude,
            d.longitude,
            d.severity,
          ),
      );

      this.saveToLocalStorage();
      console.log(
        `[DATA] Loaded: ${Object.keys(this.sites).length} sites, ${this.edges.length} edges`,
      );
    } catch (err) {
      console.error("[ERROR] DB load failed, using localStorage:", err);
      this.loadFromLocalStorage();
    }
  },

  loadFromLocalStorage() {
    try {
      const s = JSON.parse(localStorage.getItem("sim_sites") || "{}");
      const e = JSON.parse(localStorage.getItem("sim_edges") || "[]");
      const i = JSON.parse(localStorage.getItem("sim_inv") || "[]");
      const d = JSON.parse(localStorage.getItem("sim_dmg") || "[]");

      this.sites = {};
      Object.keys(s).forEach((k) => {
        const r = s[k];
        this.sites[k] = new RefugeeSite(
          r.siteId,
          r.siteName,
          r.latitude,
          r.longitude,
          r.capacity,
        );
      });
      if (!this.sites["MDN"]) {
        this.sites["MDN"] = new RefugeeSite(
          "MDN",
          "Gudang Utama Medan",
          3.595,
          98.672,
          0,
        );
      }

      this.edges =
        e.length > 0
          ? e.map((r) => new RoadEdge(r.from, r.to, r.distance, r.riskFactor))
          : this._getDefaultEdges();

      // If using default edges, also add intermediate nodes as sites
      if (e.length === 0) {
        this._addIntermediateNodes();
      }

      this.inventory = i.map(
        (r) =>
          new Inventory(r.itemId, r.itemName, r.currentStock, r.unit, r.siteId),
      );
      this.damagePoints = d.map(
        (r) => new DamagePoint(r.id, r.street, r.latitude, r.longitude),
      );
    } catch (err) {
      console.error("localStorage load failed:", err);
      this.sites = {
        MDN: new RefugeeSite("MDN", "Gudang Utama Medan", 3.595, 98.672, 0),
      };
      this.edges = this._getDefaultEdges();
      this._addIntermediateNodes();
      this.inventory = [];
      this.damagePoints = [];
    }
  },

  saveToLocalStorage() {
    localStorage.setItem("sim_sites", JSON.stringify(this.sites));
    localStorage.setItem("sim_edges", JSON.stringify(this.edges));
    localStorage.setItem("sim_inv", JSON.stringify(this.inventory));
    localStorage.setItem("sim_dmg", JSON.stringify(this.damagePoints));
  },

  async saveAndRefresh() {
    this.saveToLocalStorage();
    if (this.dbConnected) {
      try {
        await this.syncToSupabase();
      } catch (err) {
        console.warn("Sync failed:", err);
      }
    }
    this.renderAll();
  },

  async syncToSupabase() {
    const { client } = window.SupabaseConfig;

    // Sites
    const sitesPayload = Object.values(this.sites).map((s) => ({
      site_id: s.siteId,
      site_name: s.siteName,
      latitude: s.latitude,
      longitude: s.longitude,
      capacity: s.capacity,
    }));
    if (sitesPayload.length > 0) {
      const { error } = await client
        .from("refugee_sites")
        .upsert(sitesPayload, { onConflict: "site_id" });
      if (error) throw error;
    }

    // Edges - delete and reinsert
    await client
      .from("road_edges")
      .delete()
      .neq("id", "00000000-0000-0000-0000-000000000000");
    const edgesPayload = this.edges.map((e) => ({
      source_node: e.from,
      target_node: e.to,
      distance_km: e.distance,
      risk_factor: e.riskFactor,
      is_active: true,
    }));
    if (edgesPayload.length > 0) {
      const { error } = await client.from("road_edges").insert(edgesPayload);
      if (error) throw error;
    }

    // Inventory
    const invPayload = this.inventory.map((i) => ({
      item_name: i.itemName,
      current_stock: i.currentStock,
      unit: i.unit,
      site_id: i.siteId || null,
    }));
    if (invPayload.length > 0) {
      await client.from("inventory").upsert(invPayload, {
        onConflict: "item_name,site_id",
        ignoreDuplicates: false,
      });
    }

    // Damage points
    await client
      .from("damage_points")
      .delete()
      .neq("id", "00000000-0000-0000-0000-000000000000");
    const dmgPayload = this.damagePoints.map((d) => ({
      id: d.id,
      street_name: d.street,
      latitude: d.latitude,
      longitude: d.longitude,
      is_active: true,
    }));
    if (dmgPayload.length > 0) {
      await client.from("damage_points").insert(dmgPayload);
    }

    console.log("[SYNC] Synced to Supabase");
  },

  // ============================================================
  // DEFAULT EDGES (untuk mode offline / data kosong)
  // ============================================================
  _getDefaultEdges() {
    // Jaringan jalan utama dan alternatif Sumatera Utara
    // Node utama: MDN (Medan), PBS (Pematangsiantar), SIB (Sibolga), BNJ (Binjai), DEL (Deli Serdang)
    // Node perantara: kota-kota kecil sebagai jalur alternatif

    const edges = [
      // === JALUR UTAMA MEDAN - Pematangsiantar - Sibolga ===
      new RoadEdge("MDN", "TJN", 30, 1.0), // Medan → Tanjungmorawa
      new RoadEdge("TJN", "LNG", 25, 1.0), // Tanjungmorawa → Lubukpakam
      new RoadEdge("LNG", "PBS", 35, 1.0), // Lubukpakam → Pematangsiantar

      // === JALUR ALTERNATIF MEDAN → Pematangsiantar (via berbeda) ===
      new RoadEdge("MDN", "SEN", 20, 1.0), // Medan → Sunggal
      new RoadEdge("SEN", "HMB", 25, 1.0), // Sunggal → Hamparanperak
      new RoadEdge("HMB", "KLN", 30, 1.0), // Hamparanperak → Kuala Nyiur
      new RoadEdge("KLN", "PBS", 25, 1.0), // Kuala Nyiur → Pematangsiantar

      // === JALUR UTAMA MEDAN → Binjai ===
      new RoadEdge("MDN", "BNJ", 70, 1.0), // Medan → Binjai

      // === JALUR ALTERNATIF MEDAN → Binjai ===
      new RoadEdge("MDN", "KBN", 25, 1.0), // Medan → Kabanjahe (via Berastagi)
      new RoadEdge("KBN", "BRT", 30, 1.0), // Kabanjahe → Berastagi
      new RoadEdge("BRT", "DLR", 35, 1.0), // Berastagi → Doloksanggau
      new RoadEdge("DLR", "BNJ", 25, 1.0), // Doloksanggau → Binjai

      // === JALUR UTAMA Pematangsiantar → Sibolga ===
      new RoadEdge("PBS", "PDN", 40, 1.0), // Pematangsiantar → Pandan
      new RoadEdge("PDN", "SIB", 45, 1.0), // Pandan → Sibolga

      // === JALUR ALTERNATIF PBS → Sibolga (viaLintasi) ===
      new RoadEdge("PBS", "SLM", 35, 1.0), // Pematangsiantar → Salak
      new RoadEdge("SLM", "SKM", 40, 1.0), // Salak → Sitinjo
      new RoadEdge("SKM", "PKB", 30, 1.0), // Sitinjo → Pakkat
      new RoadEdge("PKB", "SIB", 35, 1.0), // Pakkat → Sibolga

      // === JALUR UTAMA Medan → Deli Serdang ===
      new RoadEdge("MDN", "DEL", 50, 1.0), // Medan → Deli Serdang

      // === JALUR ALTERNATIF Medan → Deli Serdang ===
      new RoadEdge("MDN", "PCT", 30, 1.0), // Medan → Percut
      new RoadEdge("PCT", "TBN", 25, 1.0), // Percut → Tebet
      new RoadEdge("TBN", "DEL", 20, 1.0), // Tebet → Deli Serdang

      // === JALUR BINJAI → Langsa (Timur) ===
      new RoadEdge("BNJ", "BES", 40, 1.0), // Binjai → Besitang
      new RoadEdge("BES", "PBR", 45, 1.0), // Besitang → Pematang
      new RoadEdge("PBR", "LGS", 50, 1.0), // Pematang → Langsa

      // === JALUR ALTERNATIF BNJ → LGS (via Aek Loboi) ===
      new RoadEdge("BNJ", "AKL", 35, 1.0), // Binjai → Aek Kanopan
      new RoadEdge("AKL", "KPS", 40, 1.0), // Aek Kanopan → Kisaran
      new RoadEdge("KPS", "RPS", 45, 1.0), // Kisaran → Rantauprapat
      new RoadEdge("RPS", "LGS", 55, 1.0), // Rantauprapat → Labuhan Batu → Langsa
    ];

    return edges;
  },

  _addIntermediateNodes() {
    // Koordinat node-node perantara untuk Sumatera Utara
    const intermediateNodes = {
      // Jalur Medan → Pematangsiantar
      TJN: { name: "Tanjungmorawa", lat: 3.567, lng: 98.807 },
      LNG: { name: "Lubukpakam", lat: 3.567, lng: 98.858 },
      // Jalur alternatif Medan → Pematangsiantar
      SEN: { name: "Sunggal", lat: 3.552, lng: 98.72 },
      HMB: { name: "Hamparanperak", lat: 3.532, lng: 98.755 },
      KLN: { name: "Kuala Nyiur", lat: 3.518, lng: 98.8 },
      // Jalur alternatif Medan → Binjai (via Berastagi)
      KBN: { name: "Kabanjahe", lat: 3.517, lng: 98.485 },
      BRT: { name: "Berastagi", lat: 3.192, lng: 98.508 },
      DLR: { name: "Doloksanggau", lat: 3.083, lng: 98.6 },
      // Jalur Pematangsiantar → Sibolga
      PDN: { name: "Pandan", lat: 2.658, lng: 98.958 },
      // Jalur alternatif PBS → Sibolga
      SLM: { name: "Salak", lat: 2.95, lng: 98.85 },
      SKM: { name: "Sitinjo", lat: 2.88, lng: 98.82 },
      PKB: { name: "Pakkat", lat: 2.76, lng: 98.88 },
      // Jalur alternatif Medan → Deli Serdang
      PCT: { name: "Percut", lat: 3.685, lng: 98.73 },
      TBN: { name: "Tebet", lat: 3.695, lng: 98.78 },
      // Jalur Binjai → Langsa
      BES: { name: "Besitang", lat: 4.233, lng: 98.267 },
      PBR: { name: "Pematang", lat: 4.05, lng: 98.35 },
      // Jalur alternatif BNJ → Langsa
      AKL: { name: "Aek Kanopan", lat: 3.983, lng: 98.433 },
      KPS: { name: "Kisaran", lat: 3.917, lng: 98.583 },
      RPS: { name: "Rantauprapat", lat: 2.083, lng: 99.833 },
    };

    // Add each intermediate node as a site
    Object.keys(intermediateNodes).forEach((id) => {
      if (!this.sites[id]) {
        const node = intermediateNodes[id];
        this.sites[id] = new RefugeeSite(id, node.name, node.lat, node.lng, 0);
      }
    });

    // Ensure main nodes exist
    if (!this.sites["MDN"])
      this.sites["MDN"] = new RefugeeSite(
        "MDN",
        "Gudang Utama Medan",
        3.595,
        98.672,
        0,
      );
    if (!this.sites["PBS"])
      this.sites["PBS"] = new RefugeeSite(
        "PBS",
        "Pematangsiantar",
        2.958,
        99.068,
        500,
      );
    if (!this.sites["SIB"])
      this.sites["SIB"] = new RefugeeSite("SIB", "Sibolga", 1.742, 98.778, 500);
    if (!this.sites["BNJ"])
      this.sites["BNJ"] = new RefugeeSite("BNJ", "Binjai", 3.6, 98.5, 500);
    if (!this.sites["DEL"])
      this.sites["DEL"] = new RefugeeSite(
        "DEL",
        "Deli Serdang",
        3.65,
        98.85,
        500,
      );
    if (!this.sites["LGS"])
      this.sites["LGS"] = new RefugeeSite("LGS", "Langsa", 4.5, 97.95, 500);
  },

  // ============================================================
  // REALTIME
  // ============================================================
  setupRealtimeSubscriptions() {
    if (!this.dbConnected || !window.SupabaseConfig?.client) return;
    const { client } = window.SupabaseConfig;
    this.subscriptions.damage = client
      .channel("damage-realtime")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "damage_points" },
        () => {
          this.recalculateRisks();
          this.renderAll();
        },
      )
      .subscribe();
  },

  // ============================================================
  // AUTH
  // ============================================================
  handleLogin(e) {
    e.preventDefault();
    const role = document.getElementById("login-role").value;
    const pass = document.getElementById("login-pass").value;

    if (!role) {
      this.showToast("Pilih role pengguna!", "warning");
      return;
    }
    if (pass !== this.systemPass) {
      this.showToast("Password salah!", "error");
      this.shakeLoginCard();
      return;
    }

    localStorage.setItem("current_role", role);
    this.currentUser = { role };
    this.applyPermissions(role);
    this.showToast(`Selamat datang, ${role}!`, "success");
  },

  shakeLoginCard() {
    const card = document.querySelector(".login-form-card");
    if (card) {
      card.classList.add("shake");
      setTimeout(() => card.classList.remove("shake"), 600);
    }
  },

  handleChangePassword() {
    const oldP = document.getElementById("pass-old").value;
    const newP = document.getElementById("pass-new").value;
    if (oldP !== this.systemPass) {
      this.showToast("Password lama salah!", "error");
      return;
    }
    if (!newP || newP.length < 3) {
      this.showToast("Password min. 3 karakter!", "warning");
      return;
    }
    this.systemPass = newP;
    localStorage.setItem("sys_pass", newP);
    this.showToast("Password berhasil diperbarui!", "success");
    document.getElementById("pass-old").value = "";
    document.getElementById("pass-new").value = "";
    document.getElementById("change-pass-section").classList.add("d-none");
  },

  applyPermissions(role) {
    document.getElementById("login-overlay").classList.add("hidden");
    document.getElementById("app-layout").classList.remove("hidden");

    document.getElementById("user-role-display").textContent = role;

    const navItems = {
      Administrator: [
        "nav-koordinator",
        "nav-admin",
        "nav-lapangan",
        "nav-gudang",
      ],
      Koordinator: ["nav-koordinator"],
      "Petugas Lapangan": ["nav-lapangan"],
      "Petugas Gudang": ["nav-gudang"],
    };

    // Hide all nav items
    document
      .querySelectorAll(".sidebar-nav-item")
      .forEach((el) => el.classList.add("d-none"));

    // Show relevant nav items
    const allowed = navItems[role] || ["nav-koordinator"];
    allowed.forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.classList.remove("d-none");
    });

    // Click first visible tab
    const firstTab = document.querySelector(
      ".sidebar-nav-item:not(.d-none) .nav-btn",
    );
    if (firstTab) firstTab.click();

    // Refresh map
    setTimeout(() => {
      if (this.map) {
        this.map.invalidateSize();
        this.map.setView([3.595, 98.672], 8);
      }
    }, 300);
  },

  handleLogout() {
    Object.values(this.subscriptions).forEach((sub) => sub?.unsubscribe?.());
    localStorage.removeItem("current_role");
    this.currentUser = null;
    location.reload();
  },

  // ============================================================
  // ROUTING LOGIC
  // ============================================================
  async calculateSafeRoute() {
    const destId = document.getElementById("dest-select").value;
    const destination = this.sites[destId];
    const start = this.sites["MDN"];

    if (!destination) {
      this.showToast("Pilih tujuan distribusi!", "warning");
      return;
    }

    this.clearRouteLayers();

    const routeInfo = document.getElementById("route-info");
    const routeInstr = document.getElementById("route-instructions");
    routeInfo.innerHTML = `<div class="route-loading"><div class="spin-sm"></div> Menghitung rute optimal...</div>`;
    routeInstr.innerHTML = "";
    routeInstr.style.display = "none";

    // Update edge risk factors based on current damage points
    this.recalculateRisks();

    // Strategy 1: OSRM with automatic detour finding
    const osrmSafeRoute = await this._findSafeOSRMRoute(start, destination);
    if (osrmSafeRoute) {
      this._drawSingleRoute(osrmSafeRoute, start, destination);
      return;
    }

    // Strategy 2: Dijkstra with K-shortest paths - find safe alternative
    const dijkstraSafeRoute = this._findSafeDijkstraRoute(
      start,
      destination,
      destId,
    );
    if (dijkstraSafeRoute) {
      this._renderDijkstraResult(dijkstraSafeRoute, start, destination);
      return;
    }

    // Strategy 3: If destination is isolated, try relay through intermediate nodes
    const relayRoute = this._findRelayRoute(start, destination, destId);
    if (relayRoute) {
      this._renderDijkstraResult(relayRoute, start, destination);
      return;
    }

    // Strategy 4: Always show emergency route even if it passes through damage
    // Use Dijkstra without avoiding blocked edges
    const graph = new RoadGraph();
    Object.keys(this.sites).forEach((id) => {
      const s = this.sites[id];
      graph.addNode(id, s.latitude, s.longitude);
    });
    this.edges.forEach((edge) => graph.addEdge(edge));

    const algo = new DijkstraAlgorithm(graph);
    const emergencyResult = algo.computeShortestPath("MDN", destId, false);

    if (emergencyResult.reachable && emergencyResult.path.length > 0) {
      // Show emergency route with red dashed line
      const result = {
        status: "emergency",
        primary: emergencyResult,
        relayNodes: [],
        alternatives: [],
        message: "Rute darurat - melewati area rusak",
      };
      this._renderDijkstraResult(result, start, destination);
      return;
    }

    // Truly isolated - no route at all (graph-based routing also fails)
    this._showIsolatedMessage(destination);
  },

  // ============================================================
  // FIND SAFE OSRM ROUTE (auto-detour when damage detected)
  // ============================================================
  async _findSafeOSRMRoute(start, destination) {
    const tryOSRM = async (coordsArray) => {
      const coordsStr = coordsArray.map((c) => `${c.lng},${c.lat}`).join(";");
      const url = `https://router.project-osrm.org/route/v1/driving/${coordsStr}?overview=full&geometries=geojson&steps=true`;

      try {
        const resp = await fetch(url);
        if (!resp.ok) return null;
        const data = await resp.json();
        if (data.code !== "Ok" || !data.routes?.[0]) return null;
        return data.routes[0];
      } catch (err) {
        return null;
      }
    };

    // 1. Try direct route
    const directRoute = await tryOSRM([
      { lng: start.longitude, lat: start.latitude },
      { lng: destination.longitude, lat: destination.latitude },
    ]);

    if (directRoute) {
      const routeCoords = directRoute.geometry.coordinates;
      const passingDamage = this._checkRouteThroughDamage(routeCoords);

      if (passingDamage.length === 0) {
        // Direct route is safe!
        return {
          data: this._buildOSRMRouteData(directRoute),
          status: "safe",
          distance: directRoute.distance,
          duration: directRoute.duration,
          profile: "Rute Langsung",
        };
      }
    }

    // 2. Direct route passes through damage - find detour
    if (this.damagePoints.length > 0) {
      const detourOptions = this._computeSmartDetourWaypoints(
        start,
        destination,
      );

      // Try each detour waypoint until we find a safe one
      for (const waypoints of detourOptions) {
        const coords = [
          { lng: start.longitude, lat: start.latitude },
          ...waypoints,
          { lng: destination.longitude, lat: destination.latitude },
        ];

        const route = await tryOSRM(coords);
        if (route) {
          const routeCoords = route.geometry.coordinates;
          const passingDamage = this._checkRouteThroughDamage(routeCoords);

          if (passingDamage.length === 0) {
            // Found safe detour!
            return {
              data: this._buildOSRMRouteData(route),
              status: "safe",
              distance: route.distance,
              duration: route.duration,
              profile: "Rute Sekitar (menghindari kerusakan)",
            };
          }
        }
      }
    }

    // 3. No safe route found - return direct route as emergency (still show it with red dashed line)
    if (directRoute) {
      return {
        data: this._buildOSRMRouteData(directRoute),
        status: "emergency",
        distance: directRoute.distance,
        duration: directRoute.duration,
        profile: "Rute Langsung (Darurat)",
        passesDamage: true,
      };
    }

    return null; // No OSRM route found at all
  },

  // ============================================================
  // COMPUTE SMART DETOUR WAYPOINTS
  // ============================================================
  _computeSmartDetourWaypoints(start, destination) {
    const results = [];
    const directLine = {
      fromLng: start.longitude,
      fromLat: start.latitude,
      toLng: destination.longitude,
      toLat: destination.latitude,
    };

    const lineDx = directLine.toLng - directLine.fromLng;
    const lineDy = directLine.toLat - directLine.fromLat;
    const lineLen = Math.sqrt(lineDx * lineDx + lineDy * lineDy);
    if (lineLen < 0.001) return results;

    // For each damage point, compute detour waypoints
    for (const dp of this.damagePoints) {
      const distToLine = this._pointToSegmentDistance(
        dp.longitude,
        dp.latitude,
        directLine.fromLng,
        directLine.fromLat,
        directLine.toLng,
        directLine.toLat,
      );

      // Only detour if damage is somewhat close to route
      if (distToLine > 0.3) continue;

      // Find closest point on line to damage point
      const t = Math.max(
        0,
        Math.min(
          1,
          ((dp.longitude - directLine.fromLng) * lineDx +
            (dp.latitude - directLine.fromLat) * lineDy) /
            (lineLen * lineLen),
        ),
      );
      const closestX = directLine.fromLng + t * lineDx;
      const closestY = directLine.fromLat + t * lineDy;

      // Perpendicular direction
      const perpX = -lineDy / lineLen;
      const perpY = lineDx / lineLen;

      // Try different offset distances and directions
      const offsets = [
        { dist: 0.02, sign: 1 }, // ~2km right
        { dist: 0.02, sign: -1 }, // ~2km left
        { dist: 0.04, sign: 1 }, // ~4km right
        { dist: 0.04, sign: -1 }, // ~4km left
        { dist: 0.06, sign: 1 }, // ~6km right
        { dist: 0.06, sign: -1 }, // ~6km left
        { dist: 0.08, sign: 1 }, // ~8km right
        { dist: 0.08, sign: -1 }, // ~8km left
      ];

      for (const { dist, sign } of offsets) {
        const waypoint = {
          lng: closestX + perpX * dist * sign,
          lat: closestY + perpY * dist * sign,
        };

        // Clamp to valid coordinates for Sumatra
        waypoint.lng = Math.max(97.0, Math.min(104.0, waypoint.lng));
        waypoint.lat = Math.max(0.5, Math.min(4.5, waypoint.lat));

        results.push([waypoint]);
      }
    }

    return results;
  },

  // ============================================================
  // FIND SAFE DIJKSTRA ROUTE
  // ============================================================
  _findSafeDijkstraRoute(start, destination, destId) {
    const graph = new RoadGraph();

    Object.keys(this.sites).forEach((id) => {
      const s = this.sites[id];
      graph.addNode(id, s.latitude, s.longitude);
    });

    this.edges.forEach((edge) => graph.addEdge(edge));

    const algo = new DijkstraAlgorithm(graph);
    const allNodes = Object.keys(this.sites);

    // Try to find safe path (avoiding blocked edges)
    const safeResult = algo.findSafeRoute("MDN", destId, allNodes);

    if (safeResult.status === "safe" || safeResult.status === "relay") {
      return safeResult;
    }

    // If direct path is not safe, still return it as emergency route
    if (safeResult.status === "emergency" && safeResult.primary) {
      return safeResult;
    }

    return null;
  },

  // ============================================================
  // FIND RELAY ROUTE (through intermediate nodes)
  // ============================================================
  _findRelayRoute(start, destination, destId) {
    const graph = new RoadGraph();
    Object.keys(this.sites).forEach((id) => {
      const s = this.sites[id];
      graph.addNode(id, s.latitude, s.longitude);
    });
    this.edges.forEach((edge) => graph.addEdge(edge));

    const algo = new DijkstraAlgorithm(graph);
    const allNodes = Object.keys(this.sites);

    // Find relay nodes that can connect source to destination
    const relayOptions = [];

    for (const nodeId of allNodes) {
      if (nodeId === "MDN" || nodeId === destId) continue;

      const toNode = algo.computeShortestPath("MDN", nodeId, true);
      const fromNode = algo.computeShortestPath(nodeId, destId, true);

      if (toNode.reachable && fromNode.reachable) {
        // Check if both segments are safe
        const toSafe = !toNode.path.some((_, i) => {
          if (i === 0) return false;
          const edge = this._getEdge(
            this.edges,
            toNode.path[i - 1],
            toNode.path[i],
          );
          return edge && edge.riskFactor >= 999;
        });

        const fromSafe = !fromNode.path.some((_, i) => {
          if (i === 0) return false;
          const edge = this._getEdge(
            this.edges,
            fromNode.path[i - 1],
            fromNode.path[i],
          );
          return edge && edge.riskFactor >= 999;
        });

        if (toSafe && fromSafe) {
          relayOptions.push({
            nodeId,
            totalCost: toNode.cost + fromNode.cost,
            toPath: toNode.path,
            fromPath: fromNode.path,
          });
        }
      }
    }

    if (relayOptions.length === 0) return null;

    // Sort by total cost and pick best
    relayOptions.sort((a, b) => a.totalCost - b.totalCost);
    const best = relayOptions[0];

    const combinedPath = [...best.toPath, ...best.fromPath.slice(1)];
    const combinedDistance = this._calculatePathDistance(combinedPath);

    return {
      status: "relay",
      primary: {
        path: combinedPath,
        distanceKm: combinedDistance,
        reachable: true,
      },
      relayNode: best.nodeId,
    };
  },

  _getEdge(edges, from, to) {
    return edges.find(
      (e) =>
        (e.from === from && e.to === to) || (e.from === to && e.to === from),
    );
  },

  _calculatePathDistance(path) {
    let total = 0;
    for (let i = 0; i < path.length - 1; i++) {
      const edge = this._getEdge(this.edges, path[i], path[i + 1]);
      if (edge) total += edge.distance;
    }
    return parseFloat(total.toFixed(2));
  },

  // ============================================================
  // SHOW SINGLE SAFE ROUTE ON MAP
  // ============================================================
  _drawSingleRoute(routeData, start, destination) {
    const colors = { safe: "#22c55e", emergency: "#ef4444" };
    const color = colors[routeData.status] || "#22c55e";

    const geoData = routeData.data;

    // Draw route with dashed red line if it passes through damage
    const isDanger = routeData.status === "emergency" || routeData.passesDamage;
    this.currentRouteLayer = L.geoJSON(geoData, {
      style: {
        color,
        weight: 6,
        opacity: 0.9,
        dashArray: isDanger ? "10,8" : "",
        lineCap: "round",
      },
    }).addTo(this.map);

    this.map.fitBounds(this.currentRouteLayer.getBounds(), {
      padding: [60, 60],
    });

    // Store coords for instructions
    const coords = geoData.features[0].geometry.coordinates.map((c) => [
      c[1],
      c[0],
    ]);
    this.currentRouteCoords = coords;

    // Build route info HTML
    const distKm = (routeData.distance / 1000).toFixed(1);
    const durMin = Math.round(routeData.duration / 60);

    const isDangerRoute =
      routeData.status === "emergency" || routeData.passesDamage;
    document.getElementById("route-info").innerHTML = `
      <div class="route-result">
        <div class="route-badge ${isDangerRoute ? "badge-danger" : "badge-safe"}">
          <i class="fas ${isDangerRoute ? "fa-triangle-exclamation" : "fa-check-circle"}"></i>
          ${isDangerRoute ? "RUTE DARURAT" : "RUTE AMAN DITEMUKAN"}
        </div>
        <div class="route-detail">
          <span class="route-from-to">${start.siteName} → ${destination.siteName}</span>
          <div class="route-stats">
            <span><i class="fas fa-road"></i> ${distKm} km</span>
            <span><i class="fas fa-clock"></i> ${durMin} menit</span>
          </div>
          <small class="route-profile-tag">${routeData.profile}</small>
        </div>
        ${isDangerRoute ? '<div class="route-warning"><i class="fas fa-triangle-exclamation"></i> Rute ini melewati area kerusakan. Gunakan dengan hati-hati.</div>' : '<div class="route-note">Rute menghindari semua zona kerusakan</div>'}
      </div>
    `;

    this._renderRouteInstructions(geoData, isDangerRoute);
  },

  // ============================================================
  // SHOW EMERGENCY ROUTE (when no safe route exists)
  // ============================================================
  _showIsolatedMessage(destination) {
    // Even if destination seems isolated, still recommend the emergency route
    const start = this.sites["MDN"];

    // Try to find any route using Dijkstra without avoiding blocked edges
    const graph = new RoadGraph();
    Object.keys(this.sites).forEach((id) => {
      const s = this.sites[id];
      graph.addNode(id, s.latitude, s.longitude);
    });
    this.edges.forEach((edge) => graph.addEdge(edge));

    const algo = new DijkstraAlgorithm(graph);
    const result = algo.computeShortestPath("MDN", destination.siteId, false);

    if (result.reachable && result.path.length > 0) {
      // Draw emergency route with red dashed line
      const latLngs = result.path
        .map((id) => {
          const s = this.sites[id];
          return s ? [s.latitude, s.longitude] : null;
        })
        .filter(Boolean);

      if (latLngs.length > 1) {
        this.currentRouteLayer = L.polyline(latLngs, {
          color: "#ef4444",
          weight: 6,
          opacity: 0.9,
          dashArray: "10,8",
          lineCap: "round",
        }).addTo(this.map);

        this.map.fitBounds(this.currentRouteLayer.getBounds(), {
          padding: [60, 60],
        });
        this.currentRouteCoords = latLngs;

        const pathNames = result.path
          .map((id) => this.sites[id]?.siteName || id)
          .join(" → ");
        const distKm = result.distanceKm.toFixed(1);

        document.getElementById("route-info").innerHTML = `
          <div class="route-result">
            <div class="route-badge badge-danger">
              <i class="fas fa-triangle-exclamation"></i> RUTE DARURAT
            </div>
            <div class="route-detail">
              <span class="route-from-to">${start.siteName} → ${destination.siteName}</span>
              <div class="route-path-nodes"><i class="fas fa-location-dot"></i> ${pathNames}</div>
              <div class="route-stats">
                <span><i class="fas fa-road"></i> ${distKm} km</span>
                <span><i class="fas fa-list"></i> ${result.path.length - 1} segmen</span>
              </div>
            </div>
            <div class="route-warning">
              <i class="fas fa-triangle-exclamation"></i> <strong>PERINGATAN:</strong> Semua jalur aman terblokir.
              Rute ini melewati area kerusakan - evaluasi kondisi lapangan sebelum berangkat!
            </div>
          </div>
        `;

        document.getElementById("route-instructions").style.display = "none";
        return;
      }
    }

    // Truly isolated - no route at all
    document.getElementById("route-info").innerHTML = `
      <div class="route-result">
        <div class="route-badge badge-danger"><i class="fas fa-times-circle"></i> TERISOLIR</div>
        <div class="route-detail">
          <span>Tidak dapat menjangkau ${destination.siteName}</span>
          <p class="route-warning mt-2">Semua jalur terblokir. Pertimbangkan distribusi udara atau dari posko terdekat.</p>
        </div>
      </div>
    `;
    document.getElementById("route-instructions").style.display = "none";
  },

  // ============================================================
  // BUILD ROUTE GeoJSON (helper)
  // ============================================================
  _buildOSRMRouteData(osrmRoute) {
    const coords = osrmRoute.geometry.coordinates;
    const steps = osrmRoute.legs[0].steps || [];

    const segments = steps.map((s, i) => {
      return {
        distance: s.distance,
        duration: s.duration,
        instruction: s.maneuver
          ? s.maneuver.modifier + " " + s.maneuver.type
          : "Lanjutkan perjalanan",
        way_points: [i === 0 ? 0 : coords.length - 1, coords.length - 1],
      };
    });

    return {
      type: "Feature",
      features: [
        {
          type: "Feature",
          geometry: osrmRoute.geometry,
          properties: {
            summary: {
              distance: osrmRoute.distance,
              duration: osrmRoute.duration,
            },
            segments: segments,
          },
        },
      ],
    };
  },

  async _orsRouteWithDangerAvoidance(start, destination) {
    const damageRadius = 0.004; // ~400m avoidance radius

    // Build circular avoidance polygons from damage points
    const avoidPolygons = this.damagePoints.map((dp) => {
      const coords = [];
      for (let i = 0; i <= 16; i++) {
        const angle = (i / 16) * 2 * Math.PI;
        coords.push([
          dp.longitude + damageRadius * Math.cos(angle),
          dp.latitude + damageRadius * Math.sin(angle),
        ]);
      }
      coords.push(coords[0]);
      return coords;
    });

    const allRoutes = [];
    const seenRoutes = new Set(); // deduplicate by route signature

    // Strategy 1: Normal routes with avoid_polygons (up to 3 attempts)
    for (let attempt = 0; attempt < 3; attempt++) {
      const body = {
        coordinates: [
          [start.longitude, start.latitude],
          [destination.longitude, destination.latitude],
        ],
        instructions: true,
        format: "geojson",
      };

      if (avoidPolygons.length > 0 && attempt === 0) {
        body.options = {
          avoid_polygons: {
            type: "MultiPolygon",
            coordinates: avoidPolygons.map((p) => [p]),
          },
        };
      }

      try {
        const resp = await fetch(
          "https://api.openrouteservice.org/v2/directions/driving-car/geojson",
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: this.ORS_TOKEN,
            },
            body: JSON.stringify(body),
          },
        );

        if (!resp.ok) {
          const errText = await resp.text();
          if (
            errText.includes("2010") ||
            errText.includes("not found") ||
            errText.includes("Unable")
          )
            break;
        }

        const data = await resp.json();
        if (!data.features?.[0]) break;

        const routeCoords = data.features[0].geometry.coordinates;
        const passingDamage = this._checkRouteThroughDamage(routeCoords);
        const summary = data.features[0].properties.summary;
        const routeKey = `${Math.round(summary.distance / 500)}-${Math.round(summary.duration / 60)}`;

        if (!seenRoutes.has(routeKey)) {
          seenRoutes.add(routeKey);
          allRoutes.push({
            data,
            status: passingDamage.length > 0 ? "emergency" : "safe",
            distance: summary.distance,
            duration: summary.duration,
            profile: "Mobil" + (attempt > 0 ? ` (Alt ${attempt + 1})` : ""),
            passesDamage: passingDamage.length > 0,
            passingDamagePoints: passingDamage,
          });
        }
      } catch (err) {
        console.warn("ORS attempt", attempt, "failed:", err.message);
        break; // Stop trying if we get an error
      }
    }

    // Strategy 2: If all routes pass through danger, find detour waypoints and reroute
    const routesThroughDanger = allRoutes.filter((r) => r.passesDamage);
    if (routesThroughDanger.length > 0 && this.damagePoints.length > 0) {
      // Compute detour waypoints that go around danger zones
      const detourWaypoints = this._computeDetourWaypoints(start, destination);
      if (detourWaypoints.length > 0) {
        const body = {
          coordinates: [
            [start.longitude, start.latitude],
            ...detourWaypoints.map((wp) => [wp.lng, wp.lat]),
            [destination.longitude, destination.latitude],
          ],
          instructions: true,
          format: "geojson",
        };

        try {
          const resp = await fetch(
            "https://api.openrouteservice.org/v2/directions/driving-car/geojson",
            {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                Authorization: this.ORS_TOKEN,
              },
              body: JSON.stringify(body),
            },
          );

          if (resp.ok) {
            const data = await resp.json();
            if (data.features?.[0]) {
              const routeCoords = data.features[0].geometry.coordinates;
              const passingDamage = this._checkRouteThroughDamage(routeCoords);
              const summary = data.features[0].properties.summary;

              allRoutes.push({
                data,
                status: passingDamage.length > 0 ? "emergency" : "safe",
                distance: summary.distance,
                duration: summary.duration,
                profile: "Via Jalur Alternatif",
                passesDamage: passingDamage.length > 0,
                passingDamagePoints: passingDamage,
              });
            }
          }
        } catch (err) {
          console.warn("ORS detour route failed:", err.message);
        }
      }
    }

    // Strategy 3: Try via avoiding tollways and ferries for different paths
    for (const avoidFeature of ["tollways", "ferries"]) {
      const body = {
        coordinates: [
          [start.longitude, start.latitude],
          [destination.longitude, destination.latitude],
        ],
        instructions: true,
        format: "geojson",
        options: { avoid_features: [avoidFeature] },
      };

      try {
        const resp = await fetch(
          "https://api.openrouteservice.org/v2/directions/driving-car/geojson",
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: this.ORS_TOKEN,
            },
            body: JSON.stringify(body),
          },
        );

        if (resp.ok) {
          const data = await resp.json();
          if (data.features?.[0]) {
            const routeCoords = data.features[0].geometry.coordinates;
            const passingDamage = this._checkRouteThroughDamage(routeCoords);
            const summary = data.features[0].properties.summary;
            const routeKey = `${Math.round(summary.distance / 500)}-${Math.round(summary.duration / 60)}`;

            if (!seenRoutes.has(routeKey)) {
              seenRoutes.add(routeKey);
              allRoutes.push({
                data,
                status: passingDamage.length > 0 ? "emergency" : "safe",
                distance: summary.distance,
                duration: summary.duration,
                profile: `Via ${avoidFeature === "tollways" ? "non-tol" : "non-feri"}`,
                passesDamage: passingDamage.length > 0,
                passingDamagePoints: passingDamage,
              });
            }
          }
        }
      } catch (_) {}
    }

    if (allRoutes.length === 0) {
      throw new Error("No route found");
    }

    this.allAlternativeRoutes = allRoutes;

    // Sort: safe routes first, then by distance
    allRoutes.sort((a, b) => {
      if (a.status === "safe" && b.status === "emergency") return -1;
      if (a.status === "emergency" && b.status === "safe") return 1;
      return a.distance - b.distance;
    });

    this._drawAlternativeRoutes(allRoutes, start, destination);
    return true;
  },

  _computeDetourWaypoints(start, destination) {
    if (this.damagePoints.length === 0) return [];

    // Find the danger zone that the direct route passes through
    const directLine = {
      from: { lng: start.longitude, lat: start.latitude },
      to: { lng: destination.longitude, lat: destination.latitude },
    };

    // Find which damage point is closest to the direct line
    let closestDmg = null;
    let minDist = Infinity;
    for (const dp of this.damagePoints) {
      const dist = this._pointToSegmentDistance(
        dp.longitude,
        dp.latitude,
        directLine.from.lng,
        directLine.from.lat,
        directLine.to.lng,
        directLine.to.lat,
      );
      if (dist < minDist) {
        minDist = dist;
        closestDmg = dp;
      }
    }

    if (!closestDmg || minDist > 0.1) return [];

    // Compute perpendicular offset to go around
    const dx = directLine.to.lng - directLine.from.lng;
    const dy = directLine.to.lat - directLine.from.lat;
    const lineLen = Math.sqrt(dx * dx + dy * dy);
    if (lineLen < 0.001) return [];

    // Find the closest point on the line to the damage point
    const t = Math.max(
      0,
      Math.min(
        1,
        ((closestDmg.longitude - directLine.from.lng) * dx +
          (closestDmg.latitude - directLine.from.lat) * dy) /
          (lineLen * lineLen),
      ),
    );
    const closestX = directLine.from.lng + t * dx;
    const closestY = directLine.from.lat + t * dy;

    // Perpendicular direction
    const perpX = -dy / lineLen;
    const perpY = dx / lineLen;

    // Determine which side is better (check both sides)
    const offset = 0.03; // ~3km offset
    const waypointA = {
      lng: closestX + perpX * offset,
      lat: closestY + perpY * offset,
    };
    const waypointB = {
      lng: closestX - perpX * offset,
      lat: closestY - perpY * offset,
    };

    // Choose side with less total damage proximity
    const scoreA = this.damagePoints.reduce(
      (sum, dp) =>
        sum +
        this._pointToSegmentDistance(
          dp.longitude,
          dp.latitude,
          start.longitude,
          start.latitude,
          waypointA.lng,
          waypointA.lat,
        ) +
        this._pointToSegmentDistance(
          dp.longitude,
          dp.latitude,
          waypointA.lng,
          waypointA.lat,
          destination.longitude,
          destination.lat,
        ),
      0,
    );
    const scoreB = this.damagePoints.reduce(
      (sum, dp) =>
        sum +
        this._pointToSegmentDistance(
          dp.longitude,
          dp.latitude,
          start.longitude,
          start.latitude,
          waypointB.lng,
          waypointB.lat,
        ) +
        this._pointToSegmentDistance(
          dp.longitude,
          dp.latitude,
          waypointB.lng,
          waypointB.lat,
          destination.longitude,
          destination.lat,
        ),
      0,
    );

    const chosen = scoreA <= scoreB ? waypointA : waypointB;

    // Clamp waypoint to reasonable bounds around Sumatra
    chosen.lng = Math.max(97.0, Math.min(104.0, chosen.lng));
    chosen.lat = Math.max(0.5, Math.min(4.5, chosen.lat));

    return [chosen];
  },

  async _orsRoute(start, destination) {
    const offset = 0.003; // ~333m radius avoidance

    // Build avoidance polygons from damage points
    const avoidPolygons = this.damagePoints.map((dp) => [
      [dp.longitude - offset, dp.latitude - offset],
      [dp.longitude + offset, dp.latitude - offset],
      [dp.longitude + offset, dp.latitude + offset],
      [dp.longitude - offset, dp.latitude + offset],
      [dp.longitude - offset, dp.latitude - offset],
    ]);

    const body = {
      coordinates: [
        [start.longitude, start.latitude],
        [destination.longitude, destination.latitude],
      ],
      instructions: true,
      format: "geojson",
    };

    if (avoidPolygons.length > 0) {
      body.options = {
        avoid_polygons: {
          type: "MultiPolygon",
          coordinates: avoidPolygons.map((p) => [p]),
        },
      };
    }

    const resp = await fetch(
      "https://api.openrouteservice.org/v2/directions/driving-car/geojson",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: this.ORS_TOKEN,
        },
        body: JSON.stringify(body),
      },
    );

    if (!resp.ok) {
      const errText = await resp.text();
      // Try fallback without avoidance if error is route not found
      if (
        errText.includes("2010") ||
        errText.includes("not found") ||
        errText.includes("Unable")
      ) {
        throw new Error("Route not found with avoidance: " + errText);
      }
      throw new Error("ORS API: " + resp.status);
    }

    const data = await resp.json();
    const routeCoords = data.features[0].geometry.coordinates;

    // Check if route passes through damage zones
    const passesDamage = this._checkRouteThroughDamage(routeCoords);

    if (passesDamage && avoidPolygons.length > 0) {
      // Try without avoidance to get route, show as emergency
      try {
        const bodyFallback = {
          coordinates: body.coordinates,
          instructions: true,
          format: "geojson",
        };
        const respFb = await fetch(
          "https://api.openrouteservice.org/v2/directions/driving-car/geojson",
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: this.ORS_TOKEN,
            },
            body: JSON.stringify(bodyFallback),
          },
        );
        if (respFb.ok) {
          const dataFb = await respFb.json();
          this._drawORSRoute(dataFb, start, destination, "emergency");
          return true;
        }
      } catch (_) {}
    }

    const status = passesDamage ? "emergency" : "safe";
    this._drawORSRoute(data, start, destination, status);
    return true;
  },

  _checkRouteThroughDamage(coords) {
    const threshold = 0.003; // ~330m threshold for point-to-route distance
    const passingDamagePoints = [];

    for (const dp of this.damagePoints) {
      let minDist = Infinity;
      for (let i = 0; i < coords.length - 1; i++) {
        const [lng1, lat1] = coords[i];
        const [lng2, lat2] = coords[i + 1];
        // Point-to-line-segment distance
        const dist = this._pointToSegmentDistance(
          dp.longitude,
          dp.latitude,
          lng1,
          lat1,
          lng2,
          lat2,
        );
        minDist = Math.min(minDist, dist);
        if (minDist < threshold) break;
      }
      if (minDist < threshold) {
        passingDamagePoints.push(dp);
      }
    }
    return passingDamagePoints;
  },

  _pointToSegmentDistance(px, py, x1, y1, x2, y2) {
    const dx = x2 - x1;
    const dy = y2 - y1;
    if (dx === 0 && dy === 0) return Math.sqrt((px - x1) ** 2 + (py - y1) ** 2);
    const t = Math.max(
      0,
      Math.min(1, ((px - x1) * dx + (py - y1) * dy) / (dx * dx + dy * dy)),
    );
    const nearX = x1 + t * dx;
    const nearY = y1 + t * dy;
    return Math.sqrt((px - nearX) ** 2 + (py - nearY) ** 2);
  },

  _drawORSRoute(data, start, dest, status) {
    const colors = { safe: "#22c55e", relay: "#f59e0b", emergency: "#ef4444" };
    const color = colors[status] || "#22c55e";
    const isDanger = status === "emergency";

    this.currentRouteLayer = L.geoJSON(data, {
      style: {
        color,
        weight: 6,
        opacity: 0.9,
        dashArray: isDanger ? "10,8" : "",
        lineCap: "round",
      },
    }).addTo(this.map);

    this.map.fitBounds(this.currentRouteLayer.getBounds(), {
      padding: [60, 60],
    });
    this.currentRouteCoords = data.features[0].geometry.coordinates.map((c) => [
      c[1],
      c[0],
    ]);

    const summary = data.features[0].properties.summary;
    const distKm = (summary.distance / 1000).toFixed(1);
    const durMin = Math.round(summary.duration / 60);

    const statusConfig = {
      safe: {
        icon: '<i class="fas fa-check-circle"></i>',
        label: "RUTE AMAN",
        cls: "badge-safe",
      },
      relay: {
        icon: '<i class="fas fa-arrows-rotate"></i>',
        label: "RUTE RELAY",
        cls: "badge-relay",
      },
      emergency: {
        icon: '<i class="fas fa-triangle-exclamation"></i>',
        label: "RUTE DARURAT",
        cls: "badge-danger",
      },
    };
    const sc = statusConfig[status] || statusConfig.safe;

    document.getElementById("route-info").innerHTML = `
      <div class="route-result">
        <div class="route-badge ${sc.cls}">${sc.icon} ${sc.label}</div>
        <div class="route-detail">
          <span class="route-from-to">${start.siteName} → ${dest.siteName}</span>
          <div class="route-stats">
            <span><i class="fas fa-road"></i> ${distKm} km</span>
            <span><i class="fas fa-clock"></i> ${durMin} menit</span>
          </div>
        </div>
        ${isDanger ? `<div class="route-warning"><i class="fas fa-triangle-exclamation"></i> Jalur ini melewati area kerusakan. Gunakan dengan hati-hati.</div>` : ""}
      </div>
    `;

    this._renderRouteInstructions(data, isDanger);
  },

  _drawAlternativeRoutes(routes, start, destination) {
    // Clear existing route layers
    this.clearRouteLayers();
    this.alternativeRouteLayers = [];

    // Sort routes: safe first, then by distance
    routes.sort((a, b) => {
      if (a.status === "safe" && b.status === "emergency") return -1;
      if (a.status === "emergency" && b.status === "safe") return 1;
      return a.distance - b.distance;
    });

    const colors = { safe: "#22c55e", relay: "#f59e0b", emergency: "#ef4444" };
    const statusConfig = {
      safe: {
        icon: '<i class="fas fa-check-circle"></i>',
        label: "AMAN",
        cls: "badge-safe",
      },
      relay: {
        icon: '<i class="fas fa-arrows-rotate"></i>',
        label: "RELAY",
        cls: "badge-relay",
      },
      emergency: {
        icon: '<i class="fas fa-triangle-exclamation"></i>',
        label: "DARURAT",
        cls: "badge-danger",
      },
    };

    // Build route selection HTML
    let routeOptionsHTML = '<div class="route-options">';

    routes.forEach((route, idx) => {
      const distKm = (route.distance / 1000).toFixed(1);
      const durMin = Math.round(route.duration / 60);
      const sc = statusConfig[route.status] || statusConfig.safe;
      const isActive = idx === 0;

      routeOptionsHTML += `
        <div class="route-option ${isActive ? "active" : ""}" data-route-idx="${idx}" onclick="controller.selectRoute(${idx})">
          <div class="route-option-header">
            <span class="route-option-badge ${sc.cls}">${sc.icon} ${sc.label}</span>
            <span class="route-option-profile">${route.profile}</span>
          </div>
          <div class="route-option-stats">
            <span>▸ ${distKm} km</span>
            <span>⏱ ${durMin} menit</span>
          </div>
          ${route.passesDamage ? '<small class="text-danger"><i class="fas fa-triangle-exclamation"></i> Melewati zona bahaya</small>' : '<small class="text-success"><i class="fas fa-check-circle"></i> Jalur aman</small>'}
        </div>
      `;
    });

    routeOptionsHTML += "</div>";

    document.getElementById("route-info").innerHTML = `
      <div class="route-result">
        <div class="route-header">
          <span class="route-from-to">${start.siteName} → ${destination.siteName}</span>
        </div>
        <p class="route-subtitle">Pilih rute yang diinginkan:</p>
        ${routeOptionsHTML}
      </div>
    `;

    // Draw all routes on map with different colors
    routes.forEach((route, idx) => {
      const routeColor = idx === 0 ? colors[route.status] : "#94a3b8";
      const routeWeight = idx === 0 ? 6 : 3;
      const routeOpacity = idx === 0 ? 0.9 : 0.5;
      const isDanger = route.status === "emergency" && idx === 0;

      const layer = L.geoJSON(route.data, {
        style: {
          color: routeColor,
          weight: routeWeight,
          opacity: routeOpacity,
          dashArray: isDanger ? "10,8" : "",
          lineCap: "round",
        },
      }).addTo(this.map);

      this.alternativeRouteLayers.push({ layer, idx, route });

      // Add click handler to select route
      layer.on("click", () => this.selectRoute(idx));
    });

    // Fit map to show all routes
    const allBounds = L.latLngBounds();
    routes.forEach((r) => {
      const coords = r.data.features[0].geometry.coordinates.map((c) => [
        c[1],
        c[0],
      ]);
      coords.forEach((c) => allBounds.extend(c));
    });
    this.map.fitBounds(allBounds, { padding: [60, 60] });

    // Select first route by default
    this.selectRoute(0);
  },

  selectRoute(idx) {
    if (!this.allAlternativeRoutes || !this.allAlternativeRoutes[idx]) return;

    const route = this.allAlternativeRoutes[idx];
    const colors = { safe: "#22c55e", relay: "#f59e0b", emergency: "#ef4444" };

    // Update UI selection
    document.querySelectorAll(".route-option").forEach((el, i) => {
      if (i === idx) el.classList.add("active");
      else el.classList.remove("active");
    });

    // Update route line styles
    this.alternativeRouteLayers?.forEach(({ layer, idx: routeIdx }) => {
      const isSelected = routeIdx === idx;
      const routeData = this.allAlternativeRoutes[routeIdx];

      layer.setStyle({
        color: isSelected ? colors[route.status] : "#94a3b8",
        weight: isSelected ? 6 : 3,
        opacity: isSelected ? 0.9 : 0.4,
        dashArray: route.status === "emergency" && isSelected ? "10,8" : "",
      });

      if (isSelected) {
        this.map.fitBounds(layer.getBounds(), { padding: [60, 60] });
      }
    });

    // Update route info with selected route details
    const start = this.sites["MDN"];
    const destId = document.getElementById("dest-select").value;
    const destination = this.sites[destId];

    const distKm = (route.distance / 1000).toFixed(1);
    const durMin = Math.round(route.duration / 60);
    const statusConfig = {
      safe: {
        icon: '<i class="fas fa-check-circle"></i>',
        label: "RUTE AMAN",
        cls: "badge-safe",
      },
      relay: {
        icon: '<i class="fas fa-arrows-rotate"></i>',
        label: "RUTE RELAY",
        cls: "badge-relay",
      },
      emergency: {
        icon: '<i class="fas fa-triangle-exclamation"></i>',
        label: "RUTE DARURAT",
        cls: "badge-danger",
      },
    };
    const sc = statusConfig[route.status] || statusConfig.safe;

    let damageWarning = "";
    if (
      route.passesDamage &&
      route.passingDamagePoints &&
      route.passingDamagePoints.length > 0
    ) {
      const dmgNames = route.passingDamagePoints
        .map((dp) => dp.street)
        .join(", ");
      damageWarning = `<div class="route-warning"><i class="fas fa-triangle-exclamation"></i> Melewati area kerusakan: <strong>${dmgNames}</strong>. Gunakan dengan hati-hati atau pilih rute alternatif.</div>`;
    } else if (route.passesDamage) {
      damageWarning = `<div class="route-warning"><i class="fas fa-triangle-exclamation"></i> Jalur ini melewati area kerusakan. Gunakan dengan hati-hati.</div>`;
    }

    document.getElementById("route-info").innerHTML = `
      <div class="route-result">
        <div class="route-badge ${sc.cls}">${sc.icon} ${sc.label}</div>
        <div class="route-detail">
          <span class="route-from-to">${start.siteName} → ${destination.siteName}</span>
          <div class="route-stats">
            <span><i class="fas fa-road"></i> ${distKm} km</span>
            <span><i class="fas fa-clock"></i> ${durMin} menit</span>
          </div>
          <small class="route-profile-tag">${route.profile}</small>
        </div>
        ${damageWarning}
        <button class="btn btn-sm btn-outline mt-2" onclick="controller.showAllRoutes()">← Kembali ke pilihan rute</button>
      </div>
    `;

    this._renderRouteInstructions(route.data, route.passesDamage);

    // Store current selected route
    this.currentSelectedRoute = route;
  },

  showAllRoutes() {
    if (this.allAlternativeRoutes?.length > 0) {
      const start = this.sites["MDN"];
      const destId = document.getElementById("dest-select").value;
      const destination = this.sites[destId];
      this._drawAlternativeRoutes(
        this.allAlternativeRoutes,
        start,
        destination,
      );
    }
  },

  _dijkstraRoute(start, dest, destId) {
    // Build graph with current risk factors
    this.recalculateRisks();
    const graph = new RoadGraph();

    Object.keys(this.sites).forEach((id) => {
      const s = this.sites[id];
      graph.addNode(id, s.latitude, s.longitude);
    });

    this.edges.forEach((edge) => graph.addEdge(edge));

    const algo = new DijkstraAlgorithm(graph);
    const allNodes = Object.keys(this.sites);
    const result = algo.findSafeRoute("MDN", destId, allNodes);

    this._renderDijkstraResult(result, start, dest);
  },

  _renderDijkstraResult(result, start, dest) {
    // Even if isolated, try to show emergency route
    if (!result.primary && result.status === "isolated") {
      // Try to find any route ignoring blocked edges
      const graph = new RoadGraph();
      Object.keys(this.sites).forEach((id) => {
        const s = this.sites[id];
        graph.addNode(id, s.latitude, s.longitude);
      });
      this.edges.forEach((edge) => graph.addEdge(edge));

      const algo = new DijkstraAlgorithm(graph);
      const destId = dest.siteId;
      const emergencyResult = algo.computeShortestPath("MDN", destId, false);

      if (emergencyResult.reachable && emergencyResult.path.length > 0) {
        // Show emergency route with red dashed line
        result = {
          status: "emergency",
          primary: emergencyResult,
          relayNodes: [],
          alternatives: [],
          message: "Rute darurat melewati area rusak",
        };
      } else {
        // Truly isolated - no route at all
        document.getElementById("route-info").innerHTML = `
          <div class="route-result">
            <div class="route-badge badge-danger"><i class="fas fa-times-circle"></i> TERISOLIR</div>
            <div class="route-detail">
              <span>Tidak dapat menjangkau ${dest.siteName}</span>
              <p class="route-warning mt-2">Semua jalur menuju tujuan terputus. Pertimbangkan jalur udara atau bantuan dari luar.</p>
            </div>
          </div>`;
        return;
      }
    }

    const { path, distanceKm } = result.primary;
    const pathNames = path
      .map((id) => this.sites[id]?.siteName || id)
      .join(" → ");

    const statusConfig = {
      safe: {
        icon: '<i class="fas fa-check-circle"></i>',
        label: "RUTE AMAN (Dijkstra)",
        cls: "badge-safe",
      },
      relay: {
        icon: '<i class="fas fa-arrows-rotate"></i>',
        label: "RUTE RELAY",
        cls: "badge-relay",
      },
      emergency: {
        icon: '<i class="fas fa-triangle-exclamation"></i>',
        label: "RUTE DARURAT",
        cls: "badge-danger",
      },
    };
    const sc = statusConfig[result.status] || statusConfig.safe;

    let relayHTML = "";
    if (result.status === "relay" && result.relayNode) {
      const relayName =
        this.sites[result.relayNode]?.siteName || result.relayNode;
      relayHTML = `<div class="relay-info">
        <strong>Titik Relay:</strong> ${relayName}<br>
        <small>Distribusi estafet melalui posko perantara</small>
      </div>`;
    }

    document.getElementById("route-info").innerHTML = `
      <div class="route-result">
        <div class="route-badge ${sc.cls}">${sc.icon} ${sc.label}</div>
        <div class="route-detail">
          <span class="route-from-to">${start.siteName} → ${dest.siteName}</span>
          <div class="route-path-nodes"><i class="fas fa-location-dot"></i> ${pathNames}</div>
          <div class="route-stats">
            <span><i class="fas fa-road"></i> ${distanceKm} km (estimasi)</span>
            <span><i class="fas fa-list"></i> ${path.length - 1} segmen</span>
          </div>
        </div>
        ${relayHTML}
        ${result.status === "emergency" ? `<div class="route-warning">⚠️ Melewati area rusak. Evaluasi kondisi lapangan.</div>` : ""}
        <div class="route-note">Rute dihitung via algoritma Dijkstra (mode offline/graph)</div>
      </div>`;

    // Draw path on map by connecting node markers
    if (path.length > 1) {
      const latLngs = path
        .map((id) => {
          const s = this.sites[id];
          return s ? [s.latitude, s.longitude] : null;
        })
        .filter(Boolean);

      const colors = {
        safe: "#22c55e",
        relay: "#f59e0b",
        emergency: "#ef4444",
      };
      const color = colors[result.status] || "#22c55e";
      const isDanger = result.status === "emergency";

      this.currentRouteLayer = L.polyline(latLngs, {
        color,
        weight: 6,
        opacity: 0.9,
        dashArray: isDanger ? "10,8" : "",
        lineCap: "round",
      }).addTo(this.map);

      this.map.fitBounds(this.currentRouteLayer.getBounds(), {
        padding: [60, 60],
      });
      this.currentRouteCoords = latLngs;
    }
  },

  _renderRouteInstructions(data, isDanger) {
    const container = document.getElementById("route-instructions");
    const segments = data.features[0].properties.segments;

    if (!segments?.[0]?.steps) {
      container.style.display = "none";
      return;
    }

    let html = '<div class="instructions-list">';
    segments[0].steps.forEach((step, i) => {
      const dist =
        step.distance > 1000
          ? (step.distance / 1000).toFixed(1) + " km"
          : Math.round(step.distance) + " m";

      const hlColor = isDanger ? "rgba(239,68,68,0.1)" : "rgba(34,197,94,0.1)";
      const hlBorder = isDanger ? "#ef4444" : "#22c55e";

      html += `
        <div class="instruction-step" id="step-${i}"
          data-start="${step.way_points[0]}" data-end="${step.way_points[1]}"
          onmouseenter="controller.highlightStep(${step.way_points[0]}, ${step.way_points[1]}, '${hlColor}', '${hlBorder}', ${i})"
          onmouseleave="controller.clearHighlight(${i})">
          <span class="step-num">${i + 1}</span>
          <span class="step-text">${step.instruction}</span>
          <span class="step-dist">${dist}</span>
        </div>`;

      // Create invisible interaction layer
      const segCoords = this.currentRouteCoords.slice(
        step.way_points[0],
        step.way_points[1] + 1,
      );
      if (segCoords.length > 1) {
        const inv = L.polyline(segCoords, {
          color: "white",
          weight: 30,
          opacity: 0,
          interactive: true,
        }).addTo(this.map);
        inv.on("mouseover", () =>
          controller.highlightStep(
            step.way_points[0],
            step.way_points[1],
            hlColor,
            hlBorder,
            i,
          ),
        );
        inv.on("mouseout", () => controller.clearHighlight(i));
        this.interactionLayers.push(inv);
      }
    });

    html += "</div>";
    container.innerHTML = html;
    container.style.display = "block";
  },

  clearRouteLayers() {
    if (this.currentRouteLayer) {
      this.map.removeLayer(this.currentRouteLayer);
      this.currentRouteLayer = null;
    }
    if (this.debugLayer) {
      this.map.removeLayer(this.debugLayer);
    }
    if (this.hoverLayer) {
      this.map.removeLayer(this.hoverLayer);
      this.hoverLayer = null;
    }
    this.debugLayer = L.layerGroup().addTo(this.map);
    this.clearInteractionLayers();
  },

  clearInteractionLayers() {
    this.interactionLayers.forEach((l) => {
      if (this.map.hasLayer(l)) this.map.removeLayer(l);
    });
    this.interactionLayers = [];
  },

  highlightStep(startIdx, endIdx, color, border, stepIdx) {
    this.clearHighlight();
    if (!this.currentRouteCoords?.length) return;

    if (!this.map.getPane("hoverPane")) {
      this.map.createPane("hoverPane");
      this.map.getPane("hoverPane").style.zIndex = 650;
      this.map.getPane("hoverPane").style.pointerEvents = "none";
    }

    const seg = this.currentRouteCoords.slice(startIdx, endIdx + 1);
    if (seg.length < 2) return;

    this.hoverLayer = L.polyline(seg, {
      color: "#f97316",
      weight: 12,
      opacity: 0.85,
      lineCap: "round",
      pane: "hoverPane",
    }).addTo(this.map);

    const li = document.getElementById(`step-${stepIdx}`);
    if (li) {
      li.style.background = color;
      li.style.borderLeftColor = border;
    }
  },

  clearHighlight(stepIdx) {
    if (this.hoverLayer) {
      this.map.removeLayer(this.hoverLayer);
      this.hoverLayer = null;
    }
    if (stepIdx !== undefined) {
      const li = document.getElementById(`step-${stepIdx}`);
      if (li) {
        li.style.background = "";
        li.style.borderLeftColor = "transparent";
      }
    }
  },

  // ============================================================
  // RISK RECALCULATION
  // ============================================================
  recalculateRisks() {
    // Reset all edges
    this.edges.forEach((e) => (e.riskFactor = 1.0));

    // Apply risk based on proximity to damage points
    this.damagePoints.forEach((dp) => {
      this.edges.forEach((edge) => {
        const from = this.sites[edge.from];
        const to = this.sites[edge.to];
        if (!from || !to) return;

        // Check if damage point is close to the edge (within ~50km threshold)
        const midLat = (from.latitude + to.latitude) / 2;
        const midLng = (from.longitude + to.longitude) / 2;
        const distDeg = Math.sqrt(
          (midLat - dp.latitude) ** 2 + (midLng - dp.longitude) ** 2,
        );

        // Also check if damage point is near either endpoint
        const distFromStart = Math.sqrt(
          (from.latitude - dp.latitude) ** 2 +
            (from.longitude - dp.longitude) ** 2,
        );
        const distFromEnd = Math.sqrt(
          (to.latitude - dp.latitude) ** 2 + (to.longitude - dp.longitude) ** 2,
        );

        const minDist = Math.min(distDeg, distFromStart, distFromEnd);

        if (minDist < 0.5) {
          // Within ~55km - blocked
          edge.riskFactor = 999.0;
        } else if (minDist < 1.0) {
          // Within ~110km - high risk
          edge.riskFactor = Math.max(edge.riskFactor, 3.0);
        }
      });
    });

    console.log(
      "[RISK] Recalculated. Blocked edges:",
      this.edges.filter((e) => e.isBlocked).length,
    );
  },

  // ============================================================
  // SITE MANAGEMENT
  // ============================================================
  async handleAddSite(e) {
    e.preventDefault();
    const name = document.getElementById("adm-name").value.trim();
    const lat = parseFloat(document.getElementById("adm-lat-manual").value);
    const lng = parseFloat(document.getElementById("adm-lng-manual").value);
    const connectTo = document.getElementById("adm-connect-to").value;

    if (!name || isNaN(lat) || isNaN(lng)) {
      this.showToast("Nama, Latitude, Longitude wajib diisi!", "warning");
      return;
    }

    const id = "POS_" + Date.now();
    this.sites[id] = new RefugeeSite(id, name, lat, lng, 500);

    // Connect to selected node or MDN by default
    const connectId = connectTo || "MDN";
    const connectSite = this.sites[connectId];
    if (connectSite) {
      // Calculate approximate distance using Haversine-lite
      const dist = this._approxDistanceKm(
        lat,
        lng,
        connectSite.latitude,
        connectSite.longitude,
      );
      this.edges.push(new RoadEdge(connectId, id, dist, 1.0));
    }

    await this.saveAndRefresh();
    this.showToast(`Posko "${name}" berhasil ditambahkan!`, "success");
    e.target.reset();
  },

  _approxDistanceKm(lat1, lng1, lat2, lng2) {
    const R = 6371;
    const dLat = ((lat2 - lat1) * Math.PI) / 180;
    const dLng = ((lng2 - lng1) * Math.PI) / 180;
    const a =
      Math.sin(dLat / 2) ** 2 +
      Math.cos((lat1 * Math.PI) / 180) *
        Math.cos((lat2 * Math.PI) / 180) *
        Math.sin(dLng / 2) ** 2;
    return parseFloat(
      (R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))).toFixed(1),
    );
  },

  async deleteSite(id) {
    if (id === "MDN") {
      this.showToast("Gudang Utama tidak dapat dihapus!", "error");
      return;
    }
    if (!confirm(`Hapus posko "${this.sites[id]?.siteName}"?`)) return;
    delete this.sites[id];
    this.edges = this.edges.filter((e) => e.from !== id && e.to !== id);
    await this.saveAndRefresh();
    this.showToast("Posko berhasil dihapus.", "success");
  },

  // ============================================================
  // DAMAGE MANAGEMENT
  // ============================================================
  async handleMarkDamage(e) {
    e.preventDefault();
    const street =
      document.getElementById("dmg-street").value.trim() || "Jalan Rusak";
    const lat = parseFloat(document.getElementById("dmg-lat-manual").value);
    const lng = parseFloat(document.getElementById("dmg-lng-manual").value);

    if (isNaN(lat) || isNaN(lng)) {
      this.showToast("Koordinat tidak valid!", "warning");
      return;
    }

    const id = "DMG_" + Date.now();
    this.damagePoints.push(new DamagePoint(id, street, lat, lng));
    this.recalculateRisks();
    await this.saveAndRefresh();
    this.showToast("Titik kerusakan berhasil ditandai!", "success");
    e.target.reset();
  },

  async deleteDamage(id) {
    if (!confirm("Tandai jalan ini sebagai aman kembali?")) return;
    this.damagePoints = this.damagePoints.filter((d) => d.id !== id);
    this.recalculateRisks();
    await this.saveAndRefresh();
    this.showToast("Jalan ditandai aman!", "success");
  },

  // ============================================================
  // FIELD REPORT
  // ============================================================
  async handleFieldReport(e) {
    e.preventDefault();
    const siteId = document.getElementById("req-site").value;
    const itemName = document.getElementById("req-item").value.trim();
    const qty = parseInt(document.getElementById("req-qty").value) || 1;
    const notes = document.getElementById("req-notes")?.value?.trim() || "";

    if (!siteId || !itemName) {
      this.showToast("Posko dan nama barang wajib diisi!", "warning");
      return;
    }

    let item = this.inventory.find(
      (i) =>
        i.itemName?.toLowerCase() === itemName.toLowerCase() &&
        i.siteId === siteId,
    );

    const poskoName = this.sites[siteId]?.siteName || siteId;

    if (!item) {
      const tempId = `temp_${Date.now()}`;
      this.inventory.push(new Inventory(tempId, itemName, qty, "Unit", siteId));
      this.showToast(
        `"${itemName}" ditambahkan ke ${poskoName} (${qty} unit)`,
        "success",
      );
    } else {
      item.currentStock += qty;
      this.showToast(
        `"${itemName}" di ${poskoName} +${qty}. Total: ${item.currentStock}`,
        "success",
      );
    }

    await this.saveAndRefresh();
    e.target.reset();
  },

  // ============================================================
  // INVENTORY MANAGEMENT
  // ============================================================
  async updateInventory(id, action) {
    const item = this.inventory.find((i) => String(i.itemId) === String(id));
    if (!item) {
      this.showToast("Item tidak ditemukan!", "error");
      return;
    }

    const qtyStr = prompt(
      `Update stok "${item.itemName}" (saat ini: ${item.currentStock} ${item.unit})\nMasukkan jumlah:`,
      "1",
    );
    if (qtyStr === null) return;

    const qty = parseInt(qtyStr);
    if (isNaN(qty) || qty < 0) {
      this.showToast("Jumlah tidak valid!", "warning");
      return;
    }

    const newStock =
      action === "add" ? item.currentStock + qty : item.currentStock - qty;
    if (newStock < 0) {
      this.showToast(`Stok tidak cukup! (${item.currentStock})`, "error");
      return;
    }

    item.currentStock = newStock;

    // Sync to DB if connected
    if (this.dbConnected && window.SupabaseConfig?.client) {
      try {
        await window.SupabaseConfig.client
          .from("inventory")
          .update({ current_stock: newStock })
          .eq("item_name", item.itemName);
      } catch (err) {
        console.warn("Inventory sync failed:", err);
      }
    }

    this.renderInventory();
    this.saveToLocalStorage();
    this.showToast(
      `Stok "${item.itemName}" diperbarui: ${newStock} ${item.unit}`,
      "success",
    );
  },

  async deleteInventory(id) {
    if (!confirm("Hapus item ini dari inventori?")) return;
    this.inventory = this.inventory.filter(
      (i) => String(i.itemId) !== String(id),
    );
    await this.saveAndRefresh();
    this.showToast("Item dihapus!", "success");
  },

  // ============================================================
  // RENDER
  // ============================================================
  renderAll() {
    // Clear map markers only
    this.map?.eachLayer((layer) => {
      if (layer instanceof L.Marker || layer instanceof L.Circle) {
        this.map.removeLayer(layer);
      }
    });

    this.renderSites();
    this.renderDamagePoints();
    this.updateDropdowns();
    this.renderInventory();
    this.renderSiteTable();
    this.renderDamageTable();
  },

  renderSites() {
    Object.values(this.sites).forEach((s) => {
      const isMain = s.siteId === "MDN";
      const markerIcon = isMain
        ? this._createMainIcon()
        : this._createSiteIcon();
      const marker = L.marker([s.latitude, s.longitude], {
        icon: markerIcon,
      }).addTo(this.map);
      marker.bindPopup(`
        <div style="font-family: 'Outfit', sans-serif; min-width: 160px;">
          <strong style="font-size: 14px;">${isMain ? '<i class="fas fa-building"></i>' : '<i class="fas fa-tent"></i>'} ${s.siteName}</strong><br>
          <small style="color: #666;">ID: ${s.siteId}</small><br>
          <small>Kapasitas: ${s.capacity} orang</small>
        </div>
      `);
    });
  },

  _createMainIcon() {
    return L.divIcon({
      html: `<div style="background:#1e40af;color:white;width:36px;height:36px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:16px;border:3px solid white;box-shadow:0 2px 8px rgba(0,0,0,0.3);"><i class="fas fa-building"></i></div>`,
      iconSize: [36, 36],
      iconAnchor: [18, 18],
      className: "",
    });
  },

  _createSiteIcon() {
    return L.divIcon({
      html: `<div style="background:#0891b2;color:white;width:30px;height:30px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:13px;border:2px solid white;box-shadow:0 2px 6px rgba(0,0,0,0.3);"><i class="fas fa-tent"></i></div>`,
      iconSize: [30, 30],
      iconAnchor: [15, 15],
      className: "",
    });
  },

  renderDamagePoints() {
    this.damagePoints.forEach((dp) => {
      const dmgIcon = L.divIcon({
        html: `<div style="background:#dc2626;color:white;width:28px;height:28px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:12px;border:2px solid white;box-shadow:0 2px 6px rgba(0,0,0,0.4);"><i class="fas fa-road-barrier"></i></div>`,
        iconSize: [28, 28],
        iconAnchor: [14, 14],
        className: "",
      });

      L.marker([dp.latitude, dp.longitude], { icon: dmgIcon })
        .addTo(this.map)
        .bindPopup(
          `<strong><i class="fas fa-triangle-exclamation"></i> JALAN RUSAK</strong><br>${dp.street}<br><small>Klik <i class="fas fa-check-circle"></i> di panel admin untuk hapus</small>`,
        );

      L.circle([dp.latitude, dp.longitude], {
        color: "#dc2626",
        weight: 1.5,
        fillColor: "#dc2626",
        fillOpacity: 0.12,
        radius: 3000,
      }).addTo(this.map);
    });
  },

  updateDropdowns() {
    const options = Object.values(this.sites)
      .filter((s) => s.siteId !== "MDN")
      .map((s) => `<option value="${s.siteId}">${s.siteName}</option>`)
      .join("");

    const allOptions = Object.values(this.sites)
      .map((s) => `<option value="${s.siteId}">${s.siteName}</option>`)
      .join("");

    const destSelect = document.getElementById("dest-select");
    if (destSelect)
      destSelect.innerHTML =
        `<option value="">Pilih posko tujuan...</option>` + options;

    const reqSite = document.getElementById("req-site");
    if (reqSite)
      reqSite.innerHTML = `<option value="">Pilih posko...</option>` + options;

    const admConnect = document.getElementById("adm-connect-to");
    if (admConnect)
      admConnect.innerHTML =
        `<option value="MDN">Gudang Utama (MDN)</option>` + options;
  },

  renderInventory() {
    const body = document.getElementById("inv-body");
    if (!body) return;

    if (!this.inventory || this.inventory.length === 0) {
      body.innerHTML = `<tr><td colspan="6" class="empty-row">Belum ada data inventori</td></tr>`;
      return;
    }

    body.innerHTML = this.inventory
      .map((i) => {
        const safeId = String(i.itemId || "").replace(/'/g, "\\'");
        const poskoName =
          i.siteId && this.sites[i.siteId]
            ? this.sites[i.siteId].siteName
            : "Gudang Utama";
        const stockClass =
          i.currentStock <= 0
            ? "stock-empty"
            : i.currentStock < 20
              ? "stock-low"
              : "stock-ok";

        return `
        <tr>
          <td><span class="item-name">${i.itemName || "Unknown"}</span></td>
          <td><span class="posko-badge">${poskoName}</span></td>
          <td class="${stockClass} fw-bold">${i.currentStock}</td>
          <td>${i.unit || "unit"}</td>
          <td>
            <div class="stock-actions">
              <button onclick="controller.updateInventory('${safeId}', 'add')" class="btn-stock btn-add" title="Tambah">+</button>
              <button onclick="controller.updateInventory('${safeId}', 'reduce')" class="btn-stock btn-reduce" title="Kurangi">−</button>
              <button onclick="controller.deleteInventory('${safeId}')" class="btn-stock btn-del" title="Hapus"><i class="fas fa-trash"></i></button>
            </div>
          </td>
        </tr>`;
      })
      .join("");
  },

  renderSiteTable() {
    const body = document.getElementById("site-list-body");
    if (!body) return;

    const sites = Object.values(this.sites).filter((s) => s.siteId !== "MDN");
    if (sites.length === 0) {
      body.innerHTML = `<tr><td colspan="3" class="empty-row">Belum ada posko terdaftar</td></tr>`;
      return;
    }

    body.innerHTML = sites
      .map(
        (s) => `
      <tr>
        <td><strong>${s.siteName}</strong></td>
        <td><small class="coord-text">${s.latitude.toFixed(4)}, ${s.longitude.toFixed(4)}</small></td>
        <td>
          <button class="btn-action btn-danger-sm" onclick="controller.deleteSite('${s.siteId}')">Hapus</button>
        </td>
      </tr>`,
      )
      .join("");
  },

  renderDamageTable() {
    const body = document.getElementById("damage-list-body");
    if (!body) return;

    if (this.damagePoints.length === 0) {
      body.innerHTML = `<tr><td colspan="3" class="empty-row">Tidak ada laporan kerusakan</td></tr>`;
      return;
    }

    body.innerHTML = this.damagePoints
      .map(
        (d) => `
      <tr>
        <td><strong>${d.street}</strong></td>
        <td><small class="coord-text">${d.latitude.toFixed(4)}, ${d.longitude.toFixed(4)}</small></td>
        <td>
          <button class="btn-action btn-success-sm" onclick="controller.deleteDamage('${d.id}')"><i class="fas fa-check-circle"></i> Aman</button>
        </td>
      </tr>`,
      )
      .join("");
  },

  // ============================================================
  // PRINT REPORT
  // ============================================================
  prepareReport() {
    const now = new Date();
    const dateStr = now.toLocaleDateString("id-ID", {
      weekday: "long",
      year: "numeric",
      month: "long",
      day: "numeric",
    });
    document.getElementById("print-date").textContent = dateStr;
    document.getElementById("sign-date").textContent = dateStr;

    const invBody = document.getElementById("print-inv-body");
    invBody.innerHTML =
      this.inventory
        .map((i) => {
          const posko =
            i.siteId && this.sites[i.siteId]
              ? this.sites[i.siteId].siteName
              : "Gudang Utama";
          return `<tr><td>${i.itemName}</td><td>${posko}</td><td class="text-end">${i.currentStock}</td><td>${i.unit}</td></tr>`;
        })
        .join("") ||
      `<tr><td colspan="4" class="text-center text-muted">Tidak ada data</td></tr>`;

    const siteBody = document.getElementById("print-site-body");
    siteBody.innerHTML = Object.values(this.sites)
      .map(
        (s) =>
          `<tr><td>${s.siteId}</td><td>${s.siteName}</td><td>${s.latitude.toFixed(4)}, ${s.longitude.toFixed(4)}</td></tr>`,
      )
      .join("");

    const dmgBody = document.getElementById("print-dmg-body");
    dmgBody.innerHTML =
      this.damagePoints
        .map(
          (d) =>
            `<tr><td>${d.street}</td><td>${d.latitude.toFixed(4)}, ${d.longitude.toFixed(4)}</td><td><span style="color:red">Rusak</span></td></tr>`,
        )
        .join("") ||
      `<tr><td colspan="3" class="text-center text-muted">Tidak ada kerusakan</td></tr>`;

    const routeText =
      document.getElementById("route-info")?.innerText ||
      "Belum ada rute yang dihitung.";
    document.getElementById("print-route-info").textContent = routeText;

    setTimeout(() => window.print(), 100);
  },

  async syncData() {
    this.showToast("Menyinkronkan data...", "info");
    try {
      await this.syncToSupabase();
      this.showToast("Data berhasil disinkronisasi!", "success");
    } catch (err) {
      this.showToast(
        "Sinkronisasi gagal: " + (err.message || "Error"),
        "error",
      );
    }
  },

  // ============================================================
  // TOAST NOTIFICATION
  // ============================================================
  showToast(message, type = "info") {
    const container = document.getElementById("toast-container");
    if (!container) return;

    const icons = {
      success: '<i class="fas fa-check-circle"></i>',
      error: '<i class="fas fa-times-circle"></i>',
      warning: '<i class="fas fa-triangle-exclamation"></i>',
      info: '<i class="fas fa-circle-info"></i>',
    };
    const colors = {
      success: "#22c55e",
      error: "#ef4444",
      warning: "#f59e0b",
      info: "#3b82f6",
    };

    const toast = document.createElement("div");
    toast.className = "toast-item";
    toast.style.borderLeft = `4px solid ${colors[type]}`;
    toast.innerHTML = `<span>${icons[type]}</span> <span>${message}</span>`;

    container.appendChild(toast);
    setTimeout(() => toast.classList.add("toast-show"), 10);
    setTimeout(() => {
      toast.classList.remove("toast-show");
      setTimeout(() => toast.remove(), 300);
    }, 3500);
  },
};

// Tab switching
function showTab(tabId) {
  document
    .querySelectorAll(".tab-content")
    .forEach((t) => t.classList.remove("active"));
  document
    .querySelectorAll(".nav-btn")
    .forEach((b) => b.classList.remove("active"));
  const tab = document.getElementById("tab-" + tabId);
  if (tab) tab.classList.add("active");
  const btn = document.querySelector(`[data-tab="${tabId}"]`);
  if (btn) btn.classList.add("active");

  // Refresh map when switching to koordinator
  if (tabId === "koordinator" && controller.map) {
    setTimeout(() => controller.map.invalidateSize(), 200);
  }
}

window.controller = controller;

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", () => controller.init());
} else {
  controller.init();
}

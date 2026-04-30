// ==================== DATA MODELS ====================

class RefugeeSite {
  constructor(id, name, lat, lng, capacity = 500) {
    this.siteId = id;
    this.siteName = name;
    this.latitude = parseFloat(lat);
    this.longitude = parseFloat(lng);
    this.capacity = parseInt(capacity) || 500;
  }
}

class DamagePoint {
  constructor(id, street, lat, lng, severity = 'blocked') {
    this.id = id;
    this.street = street;
    this.latitude = parseFloat(lat);
    this.longitude = parseFloat(lng);
    this.severity = severity; // 'blocked' | 'damaged'
    this.reportedAt = new Date().toISOString();
  }
}

class Inventory {
  constructor(itemId, itemName, stock, unit, siteId = null) {
    this.itemId = itemId;
    this.itemName = itemName;
    this.currentStock = parseInt(stock) || 0;
    this.unit = unit || 'unit';
    this.siteId = siteId;
  }

  addStock(qty) {
    this.currentStock += parseInt(qty);
  }

  reduceStock(qty) {
    if (this.currentStock >= qty) {
      this.currentStock -= parseInt(qty);
      return true;
    }
    return false;
  }
}

class RoadEdge {
  constructor(from, to, distance, riskFactor = 1.0) {
    this.from = from;
    this.to = to;
    this.distance = parseFloat(distance);
    this.riskFactor = parseFloat(riskFactor);
  }

  get weight() {
    return this.distance * this.riskFactor;
  }

  get isBlocked() {
    return this.riskFactor >= 999;
  }
}

class RoadGraph {
  constructor() {
    this.adjacencyList = {};
    this.nodeData = {}; // store lat/lng per node
  }

  addNode(id, lat = null, lng = null) {
    if (!this.adjacencyList[id]) this.adjacencyList[id] = [];
    if (lat !== null) this.nodeData[id] = { lat, lng };
  }

  addEdge(edge) {
    if (!this.adjacencyList[edge.from]) this.adjacencyList[edge.from] = [];
    if (!this.adjacencyList[edge.to]) this.adjacencyList[edge.to] = [];
    this.adjacencyList[edge.from].push({ node: edge.to, weight: edge.weight, distance: edge.distance, blocked: edge.isBlocked });
    this.adjacencyList[edge.to].push({ node: edge.from, weight: edge.weight, distance: edge.distance, blocked: edge.isBlocked });
  }

  hasNode(id) {
    return !!this.adjacencyList[id];
  }
}

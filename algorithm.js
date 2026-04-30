// ==================== ENHANCED DIJKSTRA ALGORITHM ====================
// Supports: shortest path, blocked-road avoidance, multi-hop relay routing

class DijkstraAlgorithm {
  constructor(graph) {
    this.graph = graph;
  }

  /**
   * Core Dijkstra - finds shortest path from source to destination
   * @param {string} source - start node ID
   * @param {string} destination - end node ID
   * @param {boolean} avoidBlocked - whether to skip blocked (riskFactor >= 999) edges
   * @returns {{ path: string[], cost: number, reachable: boolean }}
   */
  computeShortestPath(source, destination, avoidBlocked = true) {
    const adj = this.graph.adjacencyList;

    if (!adj[source] || !adj[destination]) {
      return { path: [], cost: Infinity, reachable: false };
    }

    // Initialize distances and previous-node tracking
    const dist = {};
    const prev = {};
    const visited = new Set();

    for (const node of Object.keys(adj)) {
      dist[node] = Infinity;
      prev[node] = null;
    }
    dist[source] = 0;

    // Simple priority queue via unvisited set (sufficient for hundreds of nodes)
    const unvisited = new Set(Object.keys(adj));

    while (unvisited.size > 0) {
      // Pick unvisited node with minimum distance
      let u = null;
      for (const node of unvisited) {
        if (u === null || dist[node] < dist[u]) u = node;
      }

      if (dist[u] === Infinity) break; // Remaining nodes unreachable
      if (u === destination) break;    // Found destination

      unvisited.delete(u);
      visited.add(u);

      for (const neighbor of (adj[u] || [])) {
        if (visited.has(neighbor.node)) continue;
        if (avoidBlocked && neighbor.blocked) continue; // Skip blocked roads

        const alt = dist[u] + neighbor.weight;
        if (alt < dist[neighbor.node]) {
          dist[neighbor.node] = alt;
          prev[neighbor.node] = u;
        }
      }
    }

    const path = this._reconstruct(prev, destination);
    const reachable = path.length > 0 && path[0] === source;

    return {
      path,
      cost: dist[destination],
      reachable,
      distanceKm: this._calculateDistance(path)
    };
  }

  /**
   * Find K-shortest simple paths using Yen's algorithm variant
   * @param {string} source
   * @param {string} destination
   * @param {number} K - number of alternative paths
   * @returns {Array<{ path, cost, distanceKm }>}
   */
  findKShortestPaths(source, destination, K = 3) {
    const results = [];
    const candidates = [];

    // A: first shortest path
    const first = this.computeShortestPath(source, destination, true);
    if (!first.reachable) return [];
    results.push({ ...first, label: 'Optimal' });

    for (let k = 1; k < K; k++) {
      const prevPath = results[k - 1].path;

      for (let i = 0; i < prevPath.length - 1; i++) {
        const spurNode = prevPath[i];
        const rootPath = prevPath.slice(0, i + 1);

        // Temporarily remove edges used by previous paths with same root
        const removedEdges = [];
        for (const p of results) {
          if (p.path.length > i && p.path.slice(0, i + 1).join() === rootPath.join()) {
            const u = p.path[i];
            const v = p.path[i + 1];
            // Mark as temporarily removed
            const adj = this.graph.adjacencyList;
            adj[u] = adj[u].filter(e => {
              if (e.node === v) { removedEdges.push({ from: u, edge: e }); return false; }
              return true;
            });
          }
        }

        // Temporarily remove root path nodes (except spur node) from graph
        const removedNodes = {};
        for (const node of rootPath.slice(0, -1)) {
          if (node !== spurNode) {
            removedNodes[node] = this.graph.adjacencyList[node];
            this.graph.adjacencyList[node] = [];
          }
        }

        const spurResult = this.computeShortestPath(spurNode, destination, true);

        // Restore edges and nodes
        for (const { from, edge } of removedEdges) {
          this.graph.adjacencyList[from].push(edge);
        }
        for (const [node, edges] of Object.entries(removedNodes)) {
          this.graph.adjacencyList[node] = edges;
        }

        if (spurResult.reachable && spurResult.path.length > 0) {
          const totalPath = [...rootPath.slice(0, -1), ...spurResult.path];
          const totalCost = spurResult.cost + (results[0].cost * (i / Math.max(prevPath.length - 1, 1)));
          const candidate = { path: totalPath, cost: totalCost, distanceKm: this._calculateDistance(totalPath), label: `Alternatif ${k}` };

          // Check for duplicates
          const isDuplicate = results.some(r => r.path.join() === totalPath.join()) ||
            candidates.some(c => c.path.join() === totalPath.join());

          if (!isDuplicate) {
            candidates.push(candidate);
          }
        }
      }

      if (candidates.length === 0) break;
      candidates.sort((a, b) => a.cost - b.cost);
      results.push(candidates.shift());
    }

    return results;
  }

  /**
   * MAIN ROUTING FUNCTION - Returns recommended route with fallback logic
   * 1. Try Dijkstra avoiding blocked roads (riskFactor >= 999)
   * 2. If path found, check if it passes through danger zones (riskFactor > 1) - find alternative
   * 3. If no safe path, find relay nodes (intermediate posko) that have safe access
   * 4. Last resort: return path through blocked roads with warning
   */
  findSafeRoute(source, destination, allNodeIds = []) {
    // Attempt 1: Safe route (no blocked roads)
    const safeResult = this.computeShortestPath(source, destination, true);

    if (safeResult.reachable) {
      // Check if the path goes through danger zones (edges with riskFactor > 1)
      const hasDangerZone = this._pathHasDangerZones(safeResult.path);

      if (!hasDangerZone) {
        return {
          status: 'safe',
          primary: safeResult,
          message: 'Jalur aman tersedia.',
          relayNodes: [],
          alternatives: []
        };
      }

      // Path exists but goes through danger zone - find alternative via K-shortest paths
      const alternatives = this.findKShortestPaths(source, destination, 5);

      // Find first alternative that avoids danger zones
      const safeAlternative = alternatives.find(alt =>
        alt.path.length > 0 && !this._pathHasDangerZones(alt.path)
      );

      if (safeAlternative) {
        return {
          status: 'safe',
          primary: safeAlternative,
          message: 'Jalur alternatif ditemukan untuk menghindari zona bahaya.',
          relayNodes: [],
          alternatives: alternatives.filter(a => a !== safeAlternative).slice(0, 2)
        };
      }

      // No fully safe alternative, but we have options with less danger
      // Sort by number of danger edges
      const sortedByDanger = alternatives.sort((a, b) => {
        const dangerA = this._countDangerEdges(a.path);
        const dangerB = this._countDangerEdges(b.path);
        return dangerA - dangerB;
      });

      if (sortedByDanger.length > 0 && sortedByDanger[0] !== safeResult) {
        return {
          status: 'relay',
          primary: sortedByDanger[0],
          message: 'Jalur dengan risiko minimal ditemukan.',
          relayNodes: [],
          alternatives: sortedByDanger.slice(1, 3)
        };
      }
    }

    // Attempt 2: Find relay nodes - nodes that are reachable from source AND from destination safely
    const relayOptions = [];
    for (const nodeId of allNodeIds) {
      if (nodeId === source || nodeId === destination) continue;
      const toRelay = this.computeShortestPath(source, nodeId, true);
      const fromRelay = this.computeShortestPath(nodeId, destination, true);
      if (toRelay.reachable && fromRelay.reachable) {
        relayOptions.push({
          nodeId,
          totalCost: toRelay.cost + fromRelay.cost,
          toRelayCost: toRelay.cost,
          fromRelayCost: fromRelay.cost,
          toRelayPath: toRelay.path,
          fromRelayPath: fromRelay.path,
          toRelayKm: toRelay.distanceKm,
          fromRelayKm: fromRelay.distanceKm
        });
      }
    }

    if (relayOptions.length > 0) {
      // Sort by total cost, pick best
      relayOptions.sort((a, b) => a.totalCost - b.totalCost);
      const bestRelay = relayOptions[0];

      // Build combined path (avoid duplicate relay node)
      const combinedPath = [...bestRelay.toRelayPath, ...bestRelay.fromRelayPath.slice(1)];

      return {
        status: 'relay',
        primary: {
          path: combinedPath,
          cost: bestRelay.totalCost,
          distanceKm: (bestRelay.toRelayKm + bestRelay.fromRelayKm),
          reachable: true
        },
        relayNode: bestRelay.nodeId,
        relayNodes: relayOptions.slice(0, 3),
        message: `Jalur langsung terblokir. Rute melalui ${bestRelay.nodeId}.`,
        alternatives: relayOptions.slice(1, 3)
      };
    }

    // Attempt 3: Force route ignoring blocked roads (emergency)
    const emergencyResult = this.computeShortestPath(source, destination, false);

    if (emergencyResult.reachable) {
      return {
        status: 'emergency',
        primary: emergencyResult,
        relayNodes: [],
        alternatives: [],
        message: '⚠️ Semua jalur aman terblokir. Rute darurat melewati area rusak.'
      };
    }

    // Total isolation
    return {
      status: 'isolated',
      primary: null,
      relayNodes: [],
      alternatives: [],
      message: '❌ Tujuan tidak dapat dijangkau. Semua akses terputus.'
    };
  }

  /**
   * Check if a path contains edges with danger zones (riskFactor > 1)
   */
  _pathHasDangerZones(path) {
    return this._countDangerEdges(path) > 0;
  }

  /**
   * Count number of danger edges in a path
   */
  _countDangerEdges(path) {
    if (!path || path.length < 2) return 0;

    let dangerCount = 0;
    const adj = this.graph.adjacencyList;

    for (let i = 0; i < path.length - 1; i++) {
      const from = path[i];
      const to = path[i + 1];
      const edge = (adj[from] || []).find(e => e.node === to);
      if (edge && edge.riskFactor > 1) {
        dangerCount++;
      }
    }

    return dangerCount;
  }

  _reconstruct(prev, end) {
    const path = [];
    let curr = end;
    const visited = new Set();

    while (curr !== null && !visited.has(curr)) {
      path.unshift(curr);
      visited.add(curr);
      curr = prev[curr];
    }

    return path;
  }

  _calculateDistance(path) {
    let total = 0;
    const adj = this.graph.adjacencyList;

    for (let i = 0; i < path.length - 1; i++) {
      const from = path[i];
      const to = path[i + 1];
      const edge = (adj[from] || []).find(e => e.node === to);
      if (edge) total += edge.distance;
    }

    return parseFloat(total.toFixed(2));
  }
}

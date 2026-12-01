// Each sample records the presence of a colour boundary to its right and below.
// Absent neighbours differ from equal neighbours, so silhouettes count as well.
export function boundaries(grid) {
  return grid.map((row, y) => Array.from(row, (cell, x) => [
    x + 1 === row.length ? 2 : Number(cell !== row[x + 1]),
    y + 1 === grid.length ? 2 : Number(cell !== grid[y + 1][x]),
  ]));
}

export function profile(examples, transform = grid => grid) {
  return examples.map(({ input, output }) => [input, output].map(grid => boundaries(transform(grid))));
}

export function gridDistance(a, b) {
  const overlap = Math.min(a.length, b.length) * Math.min(a[0].length, b[0].length);
  const union = a.length * a[0].length + b.length * b[0].length - overlap;
  let mismatch = 2 * (union - overlap);
  for (let y = 0; y < Math.min(a.length, b.length); y++) {
    for (let x = 0; x < Math.min(a[0].length, b[0].length); x++) {
      mismatch += Number(a[y][x][0] !== b[y][x][0]) + Number(a[y][x][1] !== b[y][x][1]);
    }
  }
  return mismatch / (2 * union);
}

export function teachingDistance(views, peer, orders) {
  let best = 1;
  for (const view of views) {
    const costs = view.map(([input, output]) => peer.map(([otherInput, otherOutput]) =>
      (gridDistance(input, otherInput) + gridDistance(output, otherOutput)) / 2));
    for (const [a, b, c] of orders) best = Math.min(best, (costs[0][a] + costs[1][b] + costs[2][c]) / 3);
  }
  return best * 100;
}

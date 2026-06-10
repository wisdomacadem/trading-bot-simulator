let priceChart;
let equityChart;
let lastTrades = [];

const money = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD"
});

function generateMarketData(rows = 650, startPrice = 18000) {
  const data = [];
  let close = startPrice;
  let volatility = 8;
  let drift = 0.35;

  for (let i = 0; i < rows; i++) {
    if (i % 140 === 0) {
      volatility = 5 + Math.random() * 14;
      drift = (Math.random() - 0.45) * 1.4;
    }

    const open = close;
    close = close + drift + randomNormal() * volatility;
    const high = Math.max(open, close) + Math.random() * 12;
    const low = Math.min(open, close) - Math.random() * 12;
    const volume = Math.floor(500 + Math.random() * 5000);

    data.push({
      index: i,
      time: `Bar ${i + 1}`,
      open,
      high,
      low,
      close,
      volume
    });
  }

  return data;
}

function randomNormal() {
  let u = 0;
  let v = 0;
  while (u === 0) u = Math.random();
  while (v === 0) v = Math.random();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

function ema(values, period) {
  const multiplier = 2 / (period + 1);
  const result = [];
  let prev = values[0];

  values.forEach((value, index) => {
    if (index === 0) {
      result.push(value);
    } else {
      prev = value * multiplier + prev * (1 - multiplier);
      result.push(prev);
    }
  });

  return result;
}

function rsi(values, period) {
  const result = Array(values.length).fill(null);
  let gains = 0;
  let losses = 0;

  for (let i = 1; i <= period; i++) {
    const diff = values[i] - values[i - 1];
    if (diff >= 0) gains += diff;
    else losses -= diff;
  }

  let avgGain = gains / period;
  let avgLoss = losses / period;
  result[period] = 100 - 100 / (1 + avgGain / Math.max(avgLoss, 0.00001));

  for (let i = period + 1; i < values.length; i++) {
    const diff = values[i] - values[i - 1];
    const gain = Math.max(diff, 0);
    const loss = Math.max(-diff, 0);

    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;

    result[i] = 100 - 100 / (1 + avgGain / Math.max(avgLoss, 0.00001));
  }

  return result;
}

function atr(data, period) {
  const trs = data.map((bar, i) => {
    if (i === 0) return bar.high - bar.low;
    return Math.max(
      bar.high - bar.low,
      Math.abs(bar.high - data[i - 1].close),
      Math.abs(bar.low - data[i - 1].close)
    );
  });

  const result = Array(data.length).fill(null);
  for (let i = period; i < data.length; i++) {
    const slice = trs.slice(i - period + 1, i + 1);
    result[i] = slice.reduce((a, b) => a + b, 0) / period;
  }
  return result;
}

function calculatePositionSize(equity, riskPercent, stopDistance, pointValue, maxContracts = 20) {
  const dollarsAtRisk = equity * (riskPercent / 100);
  const riskPerContract = stopDistance * pointValue;
  if (riskPerContract <= 0) return 0;
  return Math.max(0, Math.min(maxContracts, Math.floor(dollarsAtRisk / riskPerContract)));
}

function runBacktest() {
  const settings = {
    initialCapital: Number(document.getElementById("initialCapital").value),
    riskPerTrade: Number(document.getElementById("riskPerTrade").value),
    fastEma: Number(document.getElementById("fastEma").value),
    slowEma: Number(document.getElementById("slowEma").value),
    rsiPeriod: Number(document.getElementById("rsiPeriod").value),
    stopAtr: Number(document.getElementById("stopAtr").value),
    targetAtr: Number(document.getElementById("targetAtr").value),
    pointValue: 2,
    commissionPerContract: 1.24,
    slippagePoints: 0.5
  };

  const market = generateMarketData();
  const closes = market.map(bar => bar.close);
  const fast = ema(closes, settings.fastEma);
  const slow = ema(closes, settings.slowEma);
  const rsiValues = rsi(closes, settings.rsiPeriod);
  const atrValues = atr(market, 14);

  let equity = settings.initialCapital;
  let position = null;
  const trades = [];
  const equityCurve = [];

  for (let i = Math.max(settings.slowEma, settings.rsiPeriod, 14); i < market.length; i++) {
    const bar = market[i];
    const signal = fast[i] > slow[i] && rsiValues[i] > 52 ? 1 : fast[i] < slow[i] && rsiValues[i] < 48 ? -1 : 0;
    const currentAtr = atrValues[i];

    if (position) {
      let exitReason = null;
      let exitPrice = bar.close;

      if (position.side === 1) {
        if (bar.low <= position.stop) {
          exitPrice = position.stop;
          exitReason = "Stop Loss";
        } else if (bar.high >= position.target) {
          exitPrice = position.target;
          exitReason = "Take Profit";
        } else if (signal === -1) {
          exitReason = "Signal Reversal";
        }
      } else {
        if (bar.high >= position.stop) {
          exitPrice = position.stop;
          exitReason = "Stop Loss";
        } else if (bar.low <= position.target) {
          exitPrice = position.target;
          exitReason = "Take Profit";
        } else if (signal === 1) {
          exitReason = "Signal Reversal";
        }
      }

      if (exitReason) {
        const grossPoints = (exitPrice - position.entryPrice) * position.side;
        const grossPnl = grossPoints * settings.pointValue * position.contracts;
        const commission = settings.commissionPerContract * position.contracts * 2;
        const netPnl = grossPnl - commission;
        equity += netPnl;

        trades.push({
          number: trades.length + 1,
          side: position.side === 1 ? "LONG" : "SHORT",
          contracts: position.contracts,
          entryIndex: position.entryIndex,
          exitIndex: i,
          entryPrice: position.entryPrice,
          exitPrice,
          pnl: netPnl,
          reason: exitReason
        });

        position = null;
      }
    }

    if (!position && signal !== 0 && currentAtr) {
      const stopDistance = currentAtr * settings.stopAtr;
      const contracts = calculatePositionSize(
        equity,
        settings.riskPerTrade,
        stopDistance,
        settings.pointValue
      );

      if (contracts > 0) {
        const entryPrice = bar.close + settings.slippagePoints * signal;
        position = {
          side: signal,
          contracts,
          entryIndex: i,
          entryPrice,
          stop: signal === 1 ? entryPrice - stopDistance : entryPrice + stopDistance,
          target: signal === 1 ? entryPrice + currentAtr * settings.targetAtr : entryPrice - currentAtr * settings.targetAtr
        };
      }
    }

    let unrealized = 0;
    if (position) {
      unrealized = (bar.close - position.entryPrice) * position.side * settings.pointValue * position.contracts;
    }

    equityCurve.push({
      time: bar.time,
      equity: equity + unrealized
    });
  }

  lastTrades = trades;
  renderStats(settings.initialCapital, equityCurve, trades);
  renderTable(trades);
  renderCharts(market, equityCurve, trades);
  updateTerminal(trades, equityCurve);
}

function renderStats(initialCapital, equityCurve, trades) {
  const finalEquity = equityCurve.at(-1).equity;
  const totalReturn = ((finalEquity / initialCapital - 1) * 100);

  const wins = trades.filter(t => t.pnl > 0);
  const losses = trades.filter(t => t.pnl < 0);
  const grossProfit = wins.reduce((sum, t) => sum + t.pnl, 0);
  const grossLoss = Math.abs(losses.reduce((sum, t) => sum + t.pnl, 0));
  const profitFactor = grossLoss === 0 ? grossProfit : grossProfit / grossLoss;

  let peak = initialCapital;
  let maxDd = 0;
  equityCurve.forEach(point => {
    peak = Math.max(peak, point.equity);
    maxDd = Math.min(maxDd, ((point.equity - peak) / peak) * 100);
  });

  document.getElementById("finalEquity").textContent = money.format(finalEquity);
  document.getElementById("totalReturn").textContent = `${totalReturn.toFixed(2)}%`;
  document.getElementById("winRate").textContent = `${trades.length ? (wins.length / trades.length * 100).toFixed(2) : 0}%`;
  document.getElementById("totalTrades").textContent = trades.length;
  document.getElementById("profitFactor").textContent = Number.isFinite(profitFactor) ? profitFactor.toFixed(2) : "∞";
  document.getElementById("maxDrawdown").textContent = `${maxDd.toFixed(2)}%`;
}

function renderTable(trades) {
  const tbody = document.getElementById("tradeTable");
  tbody.innerHTML = "";

  trades.slice(-40).reverse().forEach(trade => {
    const row = document.createElement("tr");
    const pnlClass = trade.pnl >= 0 ? "positive" : "negative";
    row.innerHTML = `
      <td>${trade.number}</td>
      <td>${trade.side}</td>
      <td>${trade.contracts}</td>
      <td>${trade.entryPrice.toFixed(2)}</td>
      <td>${trade.exitPrice.toFixed(2)}</td>
      <td class="${pnlClass}">${money.format(trade.pnl)}</td>
      <td>${trade.reason}</td>
    `;
    tbody.appendChild(row);
  });
}

function renderCharts(market, equityCurve, trades) {
  const labels = market.map(bar => bar.time);
  const closeData = market.map(bar => bar.close);

  const entryPoints = trades.map(t => ({
    x: market[t.entryIndex].time,
    y: t.entryPrice
  }));

  const exitPoints = trades.map(t => ({
    x: market[t.exitIndex].time,
    y: t.exitPrice
  }));

  if (priceChart) priceChart.destroy();
  priceChart = new Chart(document.getElementById("priceChart"), {
    type: "line",
    data: {
      labels,
      datasets: [
        {
          label: "Close",
          data: closeData,
          borderWidth: 2,
          pointRadius: 0
        },
        {
          label: "Entries",
          data: entryPoints,
          type: "scatter",
          pointRadius: 5
        },
        {
          label: "Exits",
          data: exitPoints,
          type: "scatter",
          pointRadius: 5
        }
      ]
    },
    options: {
      responsive: true,
      interaction: { mode: "index", intersect: false },
      plugins: { legend: { labels: { color: "#eef5ff" } } },
      scales: {
        x: { ticks: { color: "#93a4ba", maxTicksLimit: 8 }, grid: { color: "rgba(255,255,255,.05)" } },
        y: { ticks: { color: "#93a4ba" }, grid: { color: "rgba(255,255,255,.05)" } }
      }
    }
  });

  if (equityChart) equityChart.destroy();
  equityChart = new Chart(document.getElementById("equityChart"), {
    type: "line",
    data: {
      labels: equityCurve.map(p => p.time),
      datasets: [{
        label: "Equity",
        data: equityCurve.map(p => p.equity),
        borderWidth: 3,
        pointRadius: 0,
        tension: 0.18
      }]
    },
    options: {
      responsive: true,
      plugins: { legend: { labels: { color: "#eef5ff" } } },
      scales: {
        x: { ticks: { color: "#93a4ba", maxTicksLimit: 8 }, grid: { color: "rgba(255,255,255,.05)" } },
        y: { ticks: { color: "#93a4ba" }, grid: { color: "rgba(255,255,255,.05)" } }
      }
    }
  });
}

function updateTerminal(trades, equityCurve) {
  const lastEquity = equityCurve.at(-1).equity;
  const lastTrade = trades.at(-1);
  document.getElementById("terminalText").textContent =
`Backtest completed successfully.

Synthetic MNQ bars analyzed: 650
Trades taken: ${trades.length}
Final equity: ${money.format(lastEquity)}

Last trade:
${lastTrade ? `${lastTrade.side} ${lastTrade.contracts} contracts
Entry: ${lastTrade.entryPrice.toFixed(2)}
Exit: ${lastTrade.exitPrice.toFixed(2)}
P&L: ${money.format(lastTrade.pnl)}
Reason: ${lastTrade.reason}` : "No trades found"}

Risk engine: active
Commission/slippage: included
Journal export: ready`;
}

function downloadCSV() {
  if (!lastTrades.length) return;

  const header = ["number", "side", "contracts", "entryPrice", "exitPrice", "pnl", "reason"];
  const rows = lastTrades.map(t => header.map(key => JSON.stringify(t[key])).join(","));
  const csv = [header.join(","), ...rows].join("\n");

  const blob = new Blob([csv], { type: "text/csv" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "trade-journal.csv";
  link.click();
  URL.revokeObjectURL(url);
}

document.getElementById("runBtn").addEventListener("click", runBacktest);
document.getElementById("downloadBtn").addEventListener("click", downloadCSV);
runBacktest();

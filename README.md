# 🎨 PixelForge — Editor de Pixel Art

> Editor de pixel art completo no browser — sem dependências, sem backend. Canvas 2D puro com flood fill BFS, Bresenham, multi-frame e exportação PNG/SVG.

## ✨ Funcionalidades

| Recurso | Detalhe |
|---|---|
| **6 ferramentas** | Lápis, Borracha, Balde (flood fill BFS), Conta-gotas, Linha (Bresenham), Retângulo |
| **Pincel 1/2/3px** | Tamanhos de pincel ajustáveis |
| **Undo / Redo** | Stack de até 50 estados por frame (Ctrl+Z / Ctrl+Y) |
| **Multi-frame** | Crie múltiplos frames e visualize a animação em preview |
| **Preview animado** | Canvas de 96px com FPS configurável |
| **Export PNG** | Escalas 1×, 4× e 8× |
| **Export SVG** | Um `<rect>` por pixel — vetorial e escalável infinitamente |
| **Auto-save** | localStorage salva o projeto automaticamente |
| **Telas** | 16×16, 32×32, 48×48, 64×64 |
| **Zoom** | 50% até 1600%, com ajuste automático à tela |
| **Paleta + recentes** | 32 cores fixas + histórico das últimas 10 usadas |

## ⌨️ Atalhos de teclado

| Tecla | Ação |
|---|---|
| `P` | Lápis |
| `E` | Borracha |
| `B` | Balde |
| `I` | Conta-gotas |
| `L` | Linha |
| `R` | Retângulo |
| `G` | Mostrar/ocultar grade |
| `X` | Trocar cor primária/secundária |
| `1` `2` `3` | Tamanho do pincel |
| `+` / `-` | Zoom in / out |
| `Ctrl+Z` | Desfazer |
| `Ctrl+Y` | Refazer |

## 🚀 Como rodar

Abra `index.html` diretamente no browser — não precisa de servidor local.

```bash
git clone https://github.com/seu-usuario/pixelforge.git
cd pixelforge
# Abra index.html no Chrome, Firefox ou Edge
```

## 🌐 Deploy no GitHub Pages

```bash
git init
git add .
git commit -m "feat: pixel art editor"
git remote add origin https://github.com/seu-usuario/pixelforge.git
git push -u origin main
# Settings → Pages → Source: main / root
```

## 🔬 Algoritmos utilizados

**Flood Fill (BFS)** — O balde usa busca em largura iterativa para preencher regiões conectadas sem estourar a call stack:
```
queue = [pixel inicial]
while queue não vazia:
  pixel = queue.pop()
  se pixel.cor == cor_alvo: pintar, adicionar vizinhos
```

**Linha de Bresenham** — Rasterização eficiente de linhas sem float:
```
err = (dc > dr ? dc : -dr) / 2
loop: plot(r, c); ajustar err; mover no eixo dominante
```

**Color Packing** — Cada pixel é um `Uint32` `0xAARRGGBB`, o que reduz o uso de memória e acelera comparações no fill.

## 📦 Estrutura

```
pixelforge/
├── index.html   # Layout e UI
├── style.css    # Tema escuro + variáveis CSS
├── app.js       # Engine completa
└── README.md
```

## 🌍 Compatibilidade

Funciona em qualquer browser moderno com suporte a Canvas 2D e ES6.

## 📄 Licença

MIT

# tree-sitter-weyl

Tree-sitter grammar for [Weyl](https://github.com/weyl-lang/weyl), a declarative
language for theoretical condensed-matter physics. The grammar follows the
surface syntax implemented by Weyl's `weyl-syntax` frontend.

```weyl
model  Z₂ toric code with a rough boundary

given  Λ  : square lattice on a cylinder (circumference L, height W)
given  σ  : qubit on edges(Λ)
given  x  : small parameter

define A_v ≔ ∏_{l ∋ v} σˣ_l                    for v ∈ vertices(Λ)
define H   ≔ − J Σ_v A_v − x Σ_i σˣ_{d_i}

claim  H : Hermitian, local
claim  [A_v, B_p] = 0

expand H_eff ≔ pCUT of H around H₀ to O(x¹⁵)
```

## Syntax coverage

The grammar recognises all twelve statement verbs (`model`, `units`, `given`,
`define`, `claim`, `check`, `require`, `expand`, `solve`, `estimate`, `compare`,
`theorem`) and the expressions they contain:

- postfix superscripts, subscripts and adjoints: `σˣ_l`, `S^a_i`, `c†_{kσ}`,
  `H₀`, `x¹⁵`
- juxtaposition as multiplication, `+`/`−`/`⊕`, `*`/`/`/`·` and tensor
  products `⊗`, `⊠`, group actions `▷`
- `Σ`/`∏` with braced, angular and single-token indices, binding tighter than
  `+`/`−` and looser than juxtaposition
- commutators and anticommutators: `[A, B]`, `[A, B]₊` / `[A, B]_+`
- bras, kets, matrix elements and norms: `⟨φ|`, `|ψ⟩`, `⟨φ|O|ψ⟩`, `|G|`
- sets, parentheses and the high-level constructions `stack`, `couple`,
  `gauge`, `condense`, `boundary terms`, `dual`, `integrate out` and
  `paramagnet on`
- canonical Unicode operators with their LaTeX/ASCII fallbacks, `--` comments,
  numbers (`3.9`, `½`, `10⁻³`) and strings

Statement boundaries are decided by an external scanner. A newline ends a
statement when it is followed by a blank line, by a statement keyword in the
first column, or by end of file; every other newline is ordinary whitespace.
This keeps indented continuations and `theorem` bodies natural:

```weyl
given  𝒞 : topological order D(ℤ₂)
           with  e ↔ A_v = −1,   m ↔ B_p = −1

theorem ssb_boundary:
  for all G : finite group, H : subgroup of G
  define A ≔ 1/|H| Σ_{h₁, h₂ ∈ H} F[h₁, h₂]
  claim  A A = A
  prove automatically within 2 h
```

## Install

```console
$ npm install tree-sitter tree-sitter-weyl
```

or build the C library directly:

```console
$ tree-sitter generate
$ make
```

The generated parser is in `src/parser.c` and the scanner in `src/scanner.c`.
Bindings for C, Go, Node.js, Python, Rust and Swift are under `bindings/`.

## Editor setup

Neovim (nvim-treesitter `parsers` entry):

```lua
weyl = {
  install_info = { url = "https://github.com/weyl-lang/tree-sitter-weyl", files = { "src/parser.c", "src/scanner.c" } },
  filetype = "weyl",
}
```

Helix `languages.toml`:

```toml
[[language]]
name = "weyl"
scope = "source.weyl"
file-types = ["weyl"]
comment-token = "--"
grammar = "weyl"
```

The queries in `queries/` provide highlights, tags and local definitions.

## Development

```console
$ tree-sitter generate
$ tree-sitter test
$ tree-sitter parse path/to/model.weyl
```

The corpus under `test/corpus/` covers statements, expressions, constructions,
theorems and lexical forms. Set `XDG_CACHE_HOME` if the default cache directory
is not writable.

## License

MIT. See [LICENSE](LICENSE).

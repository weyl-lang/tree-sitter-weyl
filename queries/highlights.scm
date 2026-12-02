; Comments

(comment) @comment

; Statement keywords

[
  "model"
  "units"
  "given"
  "define"
  "claim"
  "check"
  "require"
  "expand"
  "solve"
  "estimate"
  "compare"
  "theorem"
  "prove"
  "falsify"
] @keyword

; Contextual words of derivation phrases

[
  "of"
  "in"
  "on"
  "with"
  (with_keyword)
  "to"
  "by"
  "at"
  "for"
  "under"
  "terms"
  "condensing"
  "condenses"
  "conserves"
  "and"
  "around"
  "such"
  "that"
  "modulo"
  "all"
  "from"
  "through"
  "out"
  (sector_keyword)
] @keyword.control

; High-level physics constructions

[
  (stack_keyword)
  (couple_keyword)
  (gauge_keyword)
  (condense_keyword)
  (boundary_keyword)
  (dual_keyword)
  (integrate_keyword)
  (paramagnet_keyword)
] @keyword

; Operators

[
  (colon_eq)
  (sum_operator)
  (prod_operator)
  (tensor_operator)
  (direct_sum_operator)
  (box_times_operator)
  (act_operator)
  (elem_of_operator)
  (not_elem_of_operator)
  (contains_operator)
  (bi_arrow_operator)
  (arrow_operator)
  (mapsto_operator)
  (approx_operator)
  (cohomologous_operator)
  (not_similar_operator)
  (cross_operator)
  (le_operator)
  (ge_operator)
  (double_pipe)
  (adjoint_marker)
] @operator

[
  "="
  "≈"
  "~="
  "\\approx"
  "→"
  "->"
  "\\to"
  "\\rightarrow"
  "↔"
  "<->"
  "\\leftrightarrow"
  "↦"
  "|->"
  "\\mapsto"
  "∈"
  "\\in"
  "∉"
  "\\notin"
  "∋"
  "\\ni"
  "≤"
  "<="
  "\\le"
  "\\leq"
  "≥"
  ">="
  "\\ge"
  "\\geq"
  "<"
  ">"
  "+"
  "-"
  "−"
  "/"
  "*"
  "·"
  "\\cdot"
  "⊕"
  "\\oplus"
  "⊗"
  "\\otimes"
  "⊠"
  "\\boxtimes"
  "▷"
  "\\triangleright"
  "^"
  "_"
  "|"
  "≔"
  ":="
] @operator

; Delimiters

[
  "("
  ")"
  "["
  "]"
  "{"
  "}"
  "⟨"
  "⟩"
] @punctuation.bracket

[
  ","
  ":"
  "."
] @punctuation.delimiter

; Literals

(number) @number
(string_literal) @string
(model_title) @title

; Names, indices and parameters

(theorem_head) @function
(bare_define_head) @variable
(identifier) @variable

(superscript_run) @attribute
(subscript_run) @attribute
(superscript_argument) @attribute
(subscript_argument) @attribute

(define_statement
  name: (define_lhs
    name: (postfix_atom
      base: (identifier) @function)))

(define_lhs
  parameters: (paren_group
    (postfix_atom
      base: (identifier) @variable.parameter)))

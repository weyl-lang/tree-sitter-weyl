/**
 * @file Weyl grammar for tree-sitter.
 * @author Weyl contributors
 * @license MIT
 *
 * Weyl is a declarative language for theoretical condensed-matter physics.
 * A program is a sequence of statements introduced by twelve English verbs.
 * Expressions use physics notation: Unicode canonically, LaTeX-style ASCII
 * fallbacks otherwise.  Juxtaposition is multiplication, `Σ`/`∏` bind tighter
 * than `+`/`−` and looser than juxtaposition, and `[…]`/`⟨…|…⟩` are
 * commutators and matrix elements.
 *
 * A newline is a statement boundary only when it is followed by a blank line
 * or by a statement keyword in the first column, or when it is the end of the
 * file.  That decision belongs to the external scanner, so indented continuations
 * and `theorem` bodies flow naturally through the grammar.
 */

const SUPERSCRIPT = '⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻' +
  'ᵃᵇᶜᵈᵉᶠᵍʰⁱʲᵏˡᵐⁿᵒᵖʳˢᵗᵘᵛʷˣʸᶻ';
const SUBSCRIPT = '₀₁₂₃₄₅₆₇₈₉₊₋' +
  'ₐₑₕᵢⱼₖₗₘₙₒₚᵣₛₜᵤᵥₓ';
const SCRIPTS = SUPERSCRIPT + SUBSCRIPT;

// ∂ ℏ ↑ ↓ ⊥ ±, letterlike symbols (ℂ ℤ 𝒜 …) and mathematical alphanumerics.
const IDENT_START_EXTRA = '∂ℏ↑↓⊥±\\u2100-\\u214F\\u{1D400}-\\u{1D7FF}';
const IDENT_CONTINUE_EXTRA = '∂′ℏ↑↓⊥±\\u2100-\\u214F\\u{1D400}-\\u{1D7FF}';

// XID_Start/XID_Continue minus `_` (the subscript marker), Σ/∏ (operators)
// and the Unicode script runs, which are lexed as tokens of their own.
const IDENT_START = new RegExp(
  `(?:[^\\P{XID_Start}_Σ∏${SCRIPTS}]|[${IDENT_START_EXTRA}])`, 'u');
const IDENT_CONTINUE = new RegExp(
  `(?:[^\\P{XID_Continue}_Σ∏${SCRIPTS}]|[${IDENT_CONTINUE_EXTRA}])`, 'u');

// The twelve statement-leading keywords are reserved.  tree-sitter normally
// falls back to treating a keyword as an identifier when the keyword token is
// not valid in the current parser state, which would let a statement keyword be
// swallowed by the preceding statement.  Keep them out of the identifier token
// by complementing a trie of the reserved words.
const RESERVED_WORDS = [
  'model', 'units', 'given', 'define', 'claim', 'check',
  'require', 'expand', 'solve', 'estimate', 'compare', 'theorem',
];

function escapeLiteral(text) {
  return text.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&');
}

function buildTrie(words) {
  const root = { terminal: false, children: new Map() };
  for (const word of words) {
    let node = root;
    for (const ch of word) {
      if (!node.children.has(ch)) {
        node.children.set(ch, { terminal: false, children: new Map() });
      }
      node = node.children.get(ch);
    }
    node.terminal = true;
  }
  return root;
}

function trieComplement(node, isRoot) {
  const alternatives = [];
  if (!node.terminal && !isRoot) alternatives.push('');

  const childChars = [...node.children.keys()].join('');
  for (const [ch, child] of node.children) {
    alternatives.push(escapeLiteral(ch) + trieComplement(child, false));
  }

  const alphabet = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ' + (isRoot ? '' : '0123456789');
  const excluded = '[' + [...alphabet].filter(ch => !childChars.includes(ch)).join('') + ']';
  alternatives.push(excluded + '[A-Za-z0-9]*');

  return `(?:${alternatives.join('|')})`;
}

const RESERVED_TRIE = buildTrie(RESERVED_WORDS);
// Factor Unicode suffixes out of the reserved-word trie. Repeating Unicode
// character classes at every trie branch needlessly multiplies lexer states.
const NONASCII_START = IDENT_START.source.replace('_Σ∏', '_Σ∏A-Za-z');
const NONASCII_CONTINUE = IDENT_CONTINUE.source.replace('_Σ∏', '_Σ∏A-Za-z0-9');
const IDENTIFIER = new RegExp(
  `(?:${NONASCII_START}${IDENT_CONTINUE.source}*|` +
  `[A-Za-z][A-Za-z0-9]*${NONASCII_CONTINUE}${IDENT_CONTINUE.source}*|` +
  trieComplement(RESERVED_TRIE, true) + ')', 'u');

const PREC = {
  juxtaposition: 6,
  prefix: 5,
  multiplicative: 4,
  additive: 3,
};

const commaSep1 = (rule) => seq(rule, repeat(seq(',', rule)));

module.exports = grammar({
  name: 'weyl',

  word: $ => $.identifier,

  extras: $ => [
    /[^\S\r\n]+/,
    /\r\n?|\n/,
    $.comment,
  ],

  externals: $ => [
    $._statement_separator,
    $._theorem_end,
    $._model_title,
    // Construction heads are contextual: the scanner emits one of these only
    // when the following tokens make the word a construction, exactly like the
    // reference parser's `combinator_head` lookahead.  Otherwise the word is an
    // ordinary identifier.
    $.stack_keyword,
    $.couple_keyword,
    $.gauge_keyword,
    $.condense_keyword,
    $.boundary_keyword,
    $.dual_keyword,
    $.integrate_keyword,
    $.paramagnet_keyword,
    // `with` starts a `given` clause only when its line carries a `↔` mapping.
    $.with_keyword,
    // `in` starts an `expand` sector clause only when followed by `the`/`sector`.
    $.sector_keyword,
    // A theorem name is an atom immediately followed by `:`.
    $.theorem_head,
    $.bare_define_head,
  ],

  conflicts: $ => [],

  rules: {
    // =======================================================================
    // Source file and statements
    // =======================================================================

    source_file: $ => repeat(choice(
      $._statement,
      $._statement_separator,
    )),

    _statement: $ => choice(
      $.model_statement,
      $.units_statement,
      $.given_statement,
      $.define_statement,
      $.bare_define_statement,
      $.claim_statement,
      $.check_statement,
      $.require_statement,
      $.expand_statement,
      $.solve_statement,
      $.estimate_statement,
      $.compare_statement,
      $.theorem_statement,
    ),

    model_statement: $ => seq(
      'model',
      optional(field('title', alias($._model_title, $.model_title))),
    ),

    // The reference parser treats `units` as a simple statement and bumps its
    // whole line, so anything goes after the keyword.  Structured
    // `name = value` definitions are recognised when present; every other
    // token falls back to a bare type element.
    units_statement: $ => prec.right(seq(
      'units',
      repeat(choice($.unit_definition, $._type_element)),
    )),

    unit_definition: $ => prec(2, seq(
      field('name', $._name),
      '=',
      field('value', $._expression),
    )),

    given_statement: $ => seq(
      'given',
      field('names', commaSep1($._given_name)),
      ':',
      field('type', $.type_description),
      optional($.with_clause),
    ),

    _given_name: $ => choice(
      $._name,
      $.braket_expr,
      $.paren_group,
    ),

    // The right-hand side of `given` is prose with embedded mathematics:
    // `boundary of Λ at y = 0 with dangling edges d_i`, `fermion on
    // vertices(Λ)`, `basis of ℂ[G] on edges(Λ) for g ∈ G`, and so on.
    type_description: $ => prec.right(repeat1($._type_element)),

    // `given 𝒞 : topological order D(ℤ₂)` followed by an indented
    // `with e ↔ A_v = −1, m ↔ B_p = −1` mapping.  The scanner emits the
    // `with` keyword only when the rest of its line holds such a mapping.
    with_clause: $ => prec.right(seq(
      $.with_keyword,
      repeat($._type_element),
    )),

    _type_element: $ => choice(
      $._name,
      $.braket_expr,
      $.paren_group,
      $.bracket_group,
      $.brace_group,
      $.string_literal,
      $._type_punctuation,
    ),

    // A definition body is an operand-based expression, with punctuation for
    // the prose tails the reference parser bumps (`projector onto … = 1`).
    define_body: $ => prec.right(repeat1(choice(
      $.claim_expression,
      $._punctuation,
    ))),

    define_statement: $ => prec.right(seq(
      'define',
      field('name', $.define_lhs),
      $.colon_eq,
      // The body is optional: the reference parser accepts a bare
      // `define A ≔` (and so does an editor while the line is being typed).
      optional(field('body', $.define_body)),
      optional($.for_clause),
    )),

    // Bare definition without the leading `define` keyword, e.g. `ω ≔ generator 1 of H³(ℤ₂, U(1))`.
    bare_define_statement: $ => prec.right(seq(
      field('name', $.bare_define_head),
      $.colon_eq,
      optional(field('body', $.define_body)),
      optional($.for_clause),
    )),

    define_lhs: $ => commaSep1(seq(
      field('name', $._name),
      optional(field('parameters', $.paren_group)),
    )),

    // `define A_v ≔ ∏_{l ∋ v} σˣ_l for v ∈ vertices(Λ)`
    // The binder domain is a construction operand, not a full expression: a
    // recursive domain makes conflict analysis explode without buying syntax.
    for_clause: $ => prec.right(seq(
      'for',
      commaSep1($.binder),
    )),

    binder: $ => prec.right(seq(
      field('name', $._name),
      optional(seq(
        $.elem_of_operator,
        field('domain', $.operand),
      )),
    )),

    // A claim is a sequence of clauses: an expression subject, an optional
    // predicate (`: type`, `= expr`, `condenses …`, `conserves …`), and
    // `and`/`at` continuations.  Expressions here are operand-based, not the
    // full expression grammar, so the clauses stay separable.
    claim_statement: $ => prec.right(seq(
      'claim',
      repeat($._claim_element),
    )),

    _claim_element: $ => choice(
      $.claim_clause,
      'and',
      $.at_clause,
      $._punctuation,
    ),

    claim_clause: $ => prec.right(seq(
      field('subject', $.claim_expression),
      optional($.claim_predicate),
    )),

    claim_predicate: $ => prec.right(choice(
      seq(':', optional(field('type', $.type_description))),
      $.condense_clause,
      $.conserves_clause,
      seq(field('relation', $._claim_relation), field('rhs', $.claim_expression)),
    )),

    _claim_relation: $ => choice(
      '=',
      $.approx_operator,
      $.cohomologous_operator,
      seq($.not_similar_operator, optional($.subscript_argument)),
    ),

    condense_clause: $ => prec.right(seq(
      'condenses',
      optional(field('body', $.claim_expression)),
    )),

    conserves_clause: $ => prec.right(seq(
      'conserves',
      field('body', $.type_description),
    )),

    at_clause: $ => prec.right(seq(
      'at',
      field('body', $.type_description),
    )),

    // Non-recursive claim expressions: products of applied atoms, with
    // additive chains and sums over a juxtaposed operand body.
    claim_expression: $ => prec.left(seq(
      $.claim_term,
      repeat(seq($._additive_operator, $.claim_term)),
    )),

    // Juxtaposition is part of a term here, as in the reference parser: a
    // subject runs greedily across adjacent factors until a clause keyword or
    // punctuation stops it.  Right association lets that shift win over
    // starting a new claim clause at the next word.
    claim_term: $ => prec.right(seq(
      $.claim_factor,
      repeat(choice(
        $.claim_factor,
        seq($._multiplicative_operator, $.claim_factor),
      )),
    )),

    claim_factor: $ => choice(
      $.operand_atom,
      $.aggregate_expression,
      $._claim_prefix,
      // The high-level constructions appear in define bodies and claim
      // subjects, exactly where the reference parser's `combinator_head`
      // fires.  Their head words come from the external scanner, so an
      // ordinary use (`gauge + dual`) never reaches these rules.
      $.stack_expression,
      $.couple_expression,
      $.gauge_expression,
      $.condense_expression,
      $.boundary_expression,
      $.dual_expression,
      $.integrate_expression,
      $.paramagnet_expression,
    ),

    _claim_prefix: $ => prec(PREC.prefix, seq($._prefix_operator, $.claim_factor)),

    aggregate_expression: $ => prec.right(seq(
      choice($.sum_operator, $.prod_operator),
      optional($._big_operator_index),
      optional(field('body', $.claim_term)),
    )),


    // A flat, closed prose phrase: identifiers with scripts, balanced groups,
    // strings and punctuation.  It never reaches the expression grammar, so
    // keyword-delimited statement clauses stay separable.
    phrase: $ => prec.right(repeat1($._phrase_element)),

    _phrase_element: $ => choice(
      $.phrase_atom,
      $.phrase_group,
      $.string_literal,
      $._type_punctuation,
    ),

    phrase_atom: $ => seq(
      choice($.identifier, $.number),
      repeat(choice(
        $.superscript_run,
        $.subscript_run,
        $.adjoint_marker,
        seq('^', $._phrase_script),
        seq('_', $._phrase_script),
      )),
    ),

    _phrase_script: $ => choice(
      $.identifier,
      $.number,
      $.superscript_run,
      $.subscript_run,
      $.adjoint_marker,
      $.phrase_group,
    ),

    phrase_group: $ => choice(
      seq('(', repeat($._phrase_element), ')'),
      seq('[', repeat($._phrase_element), ']'),
      seq('{', repeat($._phrase_element), '}'),
      seq('⟨', repeat($._phrase_element), '⟩'),
    ),

    // `check all claims for G = S₃, K ∈ subgroups(S₃)`
    check_statement: $ => prec.right(seq(
      'check',
      optional(field('body', $.phrase)),
      optional(seq('for', field('binders', $.phrase))),
    )),

    require_statement: $ => prec.right(seq(
      'require',
      optional(field('body', $.phrase)),
    )),

    // `expand H_eff ≔ pCUT of H around H₀ to O(x¹⁵) in the sector …`
    // Higher precedence than the `_expand_element` tail: once the optional
    // method name is taken, the statement prefers to end at a token that
    // cannot continue it (`expand H ≔ pCUT` followed by the next statement).
    expand_statement: $ => prec.right(1, seq(
      'expand',
      field('name', $._name),
      $.colon_eq,
      // Optional, as in the reference parser (`expand H ≔ of X`).
      optional(field('method', $._name)),
      repeat($._expand_element),
    )),

    _expand_element: $ => choice(
      $.expand_clause,
      $.expand_to_clause,
      $.sector_clause,
      $._type_element,
    ),

    expand_clause: $ => seq(
      choice('of', 'around'),
      field('body', $.claim_expression),
    ),

    expand_to_clause: $ => prec.right(seq(
      'to',
      field('body', $.type_description),
    )),

    sector_clause: $ => prec.right(seq(
      $.sector_keyword,
      field('body', $.type_description),
    )),

    solve_statement: $ => prec.right(seq(
      'solve',
      optional(field('goal', $.phrase)),
      optional($.for_clause),
      optional(seq('such', 'that', field('conditions', $.phrase))),
      optional(seq('modulo', field('modulo', $.phrase))),
    )),

    // The reference parser bumps the whole line, parsing parenthesised target
    // lists wherever they appear.  Keep the structured `(x_c, zν)` targets and
    // the from/by/in clauses, but let the target be prose as well.
    estimate_statement: $ => prec.right(seq(
      'estimate',
      optional(field('targets', $.paren_targets)),
      optional(field('body', $.phrase)),
      optional(seq('from', field('source', $.phrase))),
      optional(seq('by', field('method', $.phrase))),
      optional(seq('in', field('variable', $.phrase))),
    )),

    // `(x_c, zν)` — built from phrase atoms so that the parenthesised list and
    // a phrase group share their inner parse; the conflict between the two is
    // declared above and settled by this rule's precedence.
    paren_targets: $ => prec(1, seq('(', commaSep1($.phrase_atom), ')')),

    // `compare H_eff [through …] with exact spectrum`
    // The reference parser bumps the whole line, so the left operand is a
    // phrase; `through` and `with` still open their clauses because keyword
    // tokens win over identifiers where both are valid.
    compare_statement: $ => prec.right(seq(
      'compare',
      optional(field('left', $.phrase)),
      optional(seq('through', field('through', $.phrase))),
      optional(seq('with', field('right', $.phrase))),
    )),

    // =======================================================================
    // Theorems
    // =======================================================================

    theorem_statement: $ => prec.right(seq(
      'theorem',
      repeat($.theorem_item),
      optional($._theorem_end),
    )),

    // `theorem ssb_boundary:`
    theorem_name: $ => prec.right(2, seq(
      field('name', $.theorem_head),
      ':',
    )),

    // `for all G, K :`  (the rest of the line is ordinary theorem items)
    theorem_quantifier: $ => prec.right(seq(
      'for',
      'all',
      commaSep1($._name),
      ':',
    )),

    theorem_item: $ => choice(
      $.define_statement,
      $.claim_statement,
      $.prove_clause,
      $.falsify_clause,
      $.theorem_name,
      $.theorem_quantifier,
      $._expression,
      $._punctuation,
    ),

    prove_clause: $ => seq('prove', field('body', $.phrase)),

    falsify_clause: $ => seq('falsify', field('body', $.phrase)),

    // =======================================================================
    // Expressions
    // =======================================================================

    _expression: $ => $._additive,

    _additive: $ => choice(
      $._multiplicative,
      $.additive_expression,
    ),

    additive_expression: $ => prec.left(PREC.additive, seq(
      $._additive,
      $._additive_operator,
      $._multiplicative,
    )),

    _multiplicative: $ => choice(
      $._unary,
      $.multiplicative_expression,
    ),

    multiplicative_expression: $ => prec.left(PREC.multiplicative, seq(
      $._multiplicative,
      $._multiplicative_operator,
      $._unary,
    )),

    _unary: $ => choice(
      $._juxtaposition,
      $.prefix_expression,
    ),

    prefix_expression: $ => prec(PREC.prefix, seq(
      $._prefix_operator,
      $._unary,
    )),

    // Juxtaposition is multiplication.  This hidden rule is flat: a single
    // atom contributes its own node, adjacent atoms form one expression.
    _juxtaposition: $ => prec.right(PREC.juxtaposition, repeat1($._atom)),

    _atom: $ => choice(
      $.postfix_atom,
      $.paren_expr,
      $.set_literal,
      $.comm_expr,
      $.braket_expr,
      $.string_literal,
      $.sum_expression,
      $.prod_expression,
      $.stack_expression,
      $.couple_expression,
      $.gauge_expression,
      $.condense_expression,
      $.boundary_expression,
      $.dual_expression,
      $.integrate_expression,
      $.paramagnet_expression,
    ),

    _additive_operator: $ => choice(
      '+',
      '-',
      '−',
      $.direct_sum_operator,
    ),

    _multiplicative_operator: $ => choice(
      '/',
      '*',
      '·',
      '\\cdot',
      $.cross_operator,
      $.tensor_operator,
      $.box_times_operator,
      $.act_operator,
    ),

    _prefix_operator: $ => choice(
      '+',
      '-',
      '−',
    ),

    // -----------------------------------------------------------------------
    // Sums and products
    // -----------------------------------------------------------------------

    // The body is optional, as in the reference parser's `parse_big_op`: a
    // bare `Σ`/`∏` is still a complete (if unusual) expression.  The
    // with-body alternative wins by precedence over juxtaposing a bodyless
    // big operator with the following atom.
    sum_expression: $ => choice(
      prec(1, seq(
        $.sum_operator,
        optional($._big_operator_index),
        field('body', $._unary),
      )),
      seq($.sum_operator, optional($._big_operator_index)),
    ),

    prod_expression: $ => choice(
      prec(1, seq(
        $.prod_operator,
        optional($._big_operator_index),
        field('body', $._unary),
      )),
      seq($.prod_operator, optional($._big_operator_index)),
    ),

    _big_operator_index: $ => choice(
      $.subscript_argument,
      $.subscript_run,
    ),

    // -----------------------------------------------------------------------
    // High-level physics constructions
    // -----------------------------------------------------------------------

    // A construction operand is a product of applied atoms: `D(ℤ₂)`,
    // `KW(∂Λ)`, `O(x⁴)`, `D(ℤ₂) ⊠ D(ℤ₂)`.  It is deliberately not the full
    // expression grammar; nested sums and constructions stay available inside
    // parentheses, and keeping the operand language apart from juxtaposition
    // keeps the parse table small.
    operand: $ => prec.left(PREC.multiplicative, seq(
      $.operand_atom,
      repeat(seq($._multiplicative_operator, $.operand_atom)),
    )),

    operand_atom: $ => choice(
      prec.right(seq($.postfix_atom, repeat($.paren_expr))),
      $.paren_expr,
      $.set_literal,
      $.comm_expr,
      $.braket_expr,
      $.string_literal,
    ),

    // Used only where a product must stay attached (the target of `condense`).
    // Right association makes the shift into the product win over reducing the
    // construction, so `D(ℤ₂) ⊠ D(ℤ₂)` is one target.
    operand_product: $ => prec.right(seq(
      $.operand_atom,
      repeat(seq($._multiplicative_operator, $.operand_atom)),
    )),

    stack_expression: $ => prec.right(1, seq(
      $.stack_keyword,
      '(',
      commaSep1($._expression),
      ')',
    )),

    // `couple M₁, M₂ by V`
    couple_expression: $ => prec.right(1, seq(
      $.couple_keyword,
      $.operand,
      repeat(seq(choice(',', 'by'), $.operand)),
    )),

    // `gauge ℤ₂ in (J · paramagnet on vertices(Λ)) with flux energy J`
    // The `in` part is optional: the reference parser's `combinator_head`
    // recognises `gauge` from its operand alone.
    gauge_expression: $ => prec.right(1, seq(
      $.gauge_keyword,
      $.operand,
      optional(seq(
        'in',
        $.operand,
        optional(seq('with', repeat(choice('flux', 'energy')), $.operand)),
      )),
    )),

    // `condense {1, e₁e₂} in D(ℤ₂) ⊠ D(ℤ₂)`
    // The `in` target is optional, as in the reference parser.  When present
    // the target is its own product rule with no precedence annotation: on a
    // following `⊠` or `⊗` the shift into the product wins over reducing the
    // construction, so the product stays inside `condense_expression`.
    condense_expression: $ => prec.right(1, seq(
      $.condense_keyword,
      $.operand,
      optional(seq('in', field('target', $.operand_product))),
    )),

    // `boundary terms of bulk at ∂Λ condensing {1, e}`
    boundary_expression: $ => prec.right(1, seq(
      $.boundary_keyword,
      'terms',
      'of',
      $.operand,
      optional(seq('at', $.operand)),
      optional(seq('condensing', $.operand)),
    )),

    // `dual of (R + x S) under KW(∂Λ)`
    dual_expression: $ => prec.right(1, seq(
      $.dual_keyword,
      'of',
      $.operand,
      optional(seq('under', $.operand)),
    )),

    // `integrate out H₀ in H to O(x⁴)`
    integrate_expression: $ => prec.right(1, seq(
      $.integrate_keyword,
      'out',
      $.operand,
      optional(seq('in', $.operand)),
      optional(seq('to', $.operand)),
    )),

    // `paramagnet on vertices(Λ)`
    paramagnet_expression: $ => prec.right(1, seq(
      $.paramagnet_keyword,
      'on',
      $.operand,
    )),

    // -----------------------------------------------------------------------
    // Atoms, scripts and delimited groups
    // -----------------------------------------------------------------------

    postfix_atom: $ => seq(
      field('base', choice($.identifier, $.number)),
      prec.right(repeat($._postfix_script)),
    ),

    _postfix_script: $ => choice(
      $.superscript_argument,
      $.subscript_argument,
      $.subscript_run,
      $.adjoint_marker,
    ),

    // Script bodies mirror the reference parser's `parse_superscript_arg` and
    // `parse_subscript_arg`: after `^`/`_` only a single atom or a `{…}` (and
    // for subscripts `⟨…⟩`) body is taken.  Anything else — e.g. the `(2)` of
    // `x^(2)` — is left to be parsed as a juxtaposed expression, so the body
    // is optional and the bare `^`/`_` stays inside the script argument.
    superscript_argument: $ => choice(
      $.superscript_run,
      prec(1, seq('^', field('body', $._superscript_body))),
      '^',
    ),

    _superscript_body: $ => choice(
      $.identifier,
      $.number,
      $.superscript_run,
      $.adjoint_marker,
      $.brace_group,
    ),

    subscript_argument: $ => choice(
      prec(1, seq('_', field('body', $._subscript_body))),
      '_',
    ),

    _subscript_body: $ => choice(
      $.identifier,
      $.number,
      $.subscript_run,
      $.adjoint_marker,
      $.brace_group,
      $.angle_group,
    ),

    adjoint_marker: $ => choice('†', '\\dagger'),

    superscript_run: $ => token(new RegExp(`[${SUPERSCRIPT}]+`, 'u')),

    subscript_run: $ => token(new RegExp(`[${SUBSCRIPT}]+`, 'u')),

    paren_expr: $ => seq(
      '(',
      repeat(choice($._expression, $._punctuation)),
      ')',
    ),

    set_literal: $ => seq(
      '{',
      optional(commaSep1($._expression)),
      '}',
    ),

    comm_expr: $ => seq(
      '[',
      optional(seq(
        $._expression,
        optional(seq(',', optional($._expression))),
      )),
      choice(']', $._rbracket_plus),
    ),

    // Bars delimit bra/ket operands. Nested brakets remain available in
    // parentheses instead of competing with the enclosing closing bar.
    _braket_body: $ => repeat1(choice(
      $.postfix_atom,
      alias($.paren_group, $.paren_expr),
      alias($.bracket_group, $.comm_expr),
      alias($.brace_group, $.set_literal),
      $._additive_operator, $._multiplicative_operator,
      prec.right(seq(choice($.sum_operator, $.prod_operator), optional($._big_operator_index))),
    )),

    braket_expr: $ => prec.right(choice(
      seq('⟨', optional($._braket_body), '|',
        optional(seq($._braket_body, optional(seq('|', optional($._braket_body))))),
        optional('⟩')),
      seq('⟨', optional($._braket_body), '⟩'),
      seq('|', optional($._braket_body), '⟩'),
      seq('|', $._braket_body, '|'),
    )),

    // Delimited groups in prose, type descriptions and script indices.
    paren_group: $ => seq('(', repeat($._type_element), ')'),

    bracket_group: $ => seq('[', repeat($._type_element), ']'),

    brace_group: $ => seq('{', repeat($._type_element), '}'),

    angle_group: $ => seq('⟨', repeat($._type_element), '⟩'),

    // =======================================================================
    // Shared name, punctuation and lexical rules
    // =======================================================================

    _name: $ => $.postfix_atom,

    // Punctuation that an expression cannot consume.
    _punctuation: $ => choice(
      ',',
      ';',
      ':',
      '.',
      '=',
      $.colon_eq,
      $.approx_operator,
      $.cohomologous_operator,
      $.not_similar_operator,
      $.mapsto_operator,
      $.bi_arrow_operator,
      $.arrow_operator,
      $.elem_of_operator,
      $.not_elem_of_operator,
      $.contains_operator,
      $.le_operator,
      $.ge_operator,
      '<',
      '>',
      $.double_pipe,
    ),

    // Prose may also contain the arithmetic symbols that expressions use.
    _type_punctuation: $ => choice(
      $._punctuation,
      '+',
      '-',
      '−',
      '/',
      '*',
      '·',
      '\\cdot',
      $.cross_operator,
      $.direct_sum_operator,
      $.tensor_operator,
      $.box_times_operator,
      $.act_operator,
      $.sum_operator,
      $.prod_operator,
    ),

    identifier: $ => token(IDENTIFIER),

    number: $ => token(choice(
      /[0-9]+(?:\.[0-9]+)?/,
      /[½⅓⅔¼¾⅕⅙⅛]/,
    )),

    string_literal: $ => token(/"(?:[^"\\]|\\.)*"?/),

    comment: $ => token(seq('--', /[^\r\n]*/)),

    colon_eq: $ => choice('≔', ':='),

    _rbracket_plus: $ => token(choice(']₊', ']_+')),

    sum_operator: $ => choice('Σ', '\\sum'),

    prod_operator: $ => choice('∏', '\\prod'),

    tensor_operator: $ => choice('⊗', '\\otimes'),

    direct_sum_operator: $ => choice('⊕', '\\oplus'),

    box_times_operator: $ => choice('⊠', '\\boxtimes'),

    act_operator: $ => choice('▷', '\\triangleright'),

    elem_of_operator: $ => choice('∈', '\\in'),

    not_elem_of_operator: $ => choice('∉', '\\notin'),

    contains_operator: $ => choice('∋', '\\ni'),

    bi_arrow_operator: $ => choice('↔', '<->', '\\leftrightarrow'),

    arrow_operator: $ => choice('→', '->', '\\to', '\\rightarrow'),

    mapsto_operator: $ => choice('↦', '|->', '\\mapsto'),

    approx_operator: $ => choice('≈', '~=', '\\approx'),

    cohomologous_operator: $ => '~',

    not_similar_operator: $ => '≁',

    cross_operator: $ => choice('×', '\\times'),

    le_operator: $ => choice('≤', '<=', '\\le', '\\leq'),

    ge_operator: $ => choice('≥', '>=', '\\ge', '\\geq'),

    double_pipe: $ => '‖',
  },
});

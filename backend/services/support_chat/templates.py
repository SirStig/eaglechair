"""
Every sentence the guide can say. Nothing a model writes is ever shown.

Placeholders are filled only from our own records (product names, rep names,
quote numbers, state names) after control characters are stripped. The
widget renders text as React text nodes, never as HTML, so values are not
HTML-escaped here (escaping would show "&amp;" literally).
"""

from backend.services.support_chat.redact import clean_text

TEMPLATES: dict[str, str] = {
    # Menu
    "welcome": "I'm the Eagle Chair site guide. I answer from our catalog and rep list. What do you need?",
    "menu_again": "Here's what I can help with.",
    "resume": "Picking up where you left off.",
    "fallback": "I couldn't match that to a chair, a rep or a quote. Try a model number or a style, like \"6246\" or \"wood side chair\".",
    "out_of_scope": "That one needs a person. Sales can help with orders, invoices, returns and anything else outside the catalog.",
    "busy": "The guide is busy right now. You can still search below or use the links.",
    "rate_limited": "That's a lot of messages in a short time. Please wait a few minutes and try again.",
    # Products
    "ask_product": "Type a model number, a name or a style, like \"6246\", \"barstool\" or \"outdoor\".",
    "search_results": "Chairs matching \"{query}\":",
    "search_more": "Showing the top {count}. The full catalog has more.",
    "search_none": "Nothing in the catalog matched \"{query}\". Try a model number or a different word.",
    "product_one": "Here's the {name}.",
    "product_gone": "That product isn't available any more.",
    # Reps
    "ask_state": "Which state is the project in?",
    "rep_found": "Here's who covers {state}.",
    "rep_house": "{state} is handled by our main office.",
    "rep_international": "Projects outside the US are handled by our main office.",
    "bad_state": "I need a US state, like \"Texas\" or \"TX\".",
    # Quote
    "quote_start": "I'll collect what sales needs for a quote. First, which chair?",
    "quote_have_items": "Add another chair, or continue to your details.",
    "item_added": "Added {qty} × {name} to this quote.",
    "item_removed": "Removed {name} from this quote.",
    "item_limit": "A quote here can hold up to 20 chairs. Sales can add more after it's submitted.",
    "item_unknown": "Pick a chair from a card in this chat first.",
    "item_bad_quantity": "Quantity needs to be a whole number from 1 to 10,000.",
    "item_bad_option": "That finish or upholstery isn't offered on the {name}.",
    "need_item": "A quote needs at least one chair. Search for one first.",
    "ask_field": "{label}?",
    "ask_field_optional": "{label}? (optional)",
    "review": "Check this over. Nothing is sent until you tap Submit.",
    "submitted": "Sent. Your quote request number is {quote_number}. A confirmation email is on its way, and sales will follow up with pricing.",
    "submitted_rep": "Sent. Your quote request number is {quote_number}. A confirmation email is on its way. {rep} covers {state} and will follow up with pricing.",
    "submit_failed": "That didn't go through, and nothing was sent. Please try Submit again in a moment.",
    "submit_limit": "Too many quote requests from this connection. Please try again later or contact sales.",
    "submit_not_ready": "A few details are still missing.",
    "quote_cancelled": "Quote cleared. Nothing was sent.",
    "already_submitted": "That quote was already sent as {quote_number}.",
    # Field errors
    "err_name": "That doesn't look like a name.",
    "err_email": "That doesn't look like an email address.",
    "err_phone": "I need a 10-digit US phone number.",
    "err_company": "That company name is too short.",
    "err_line1": "I need a street address with a number, like \"1200 Main St\".",
    "err_city": "That doesn't look like a city.",
    "err_state": "I need a US state, like \"TX\". For projects outside the US, contact sales.",
    "err_zip": "I need a 5-digit ZIP code.",
    "field_saved": "Got it.",
}

# Display labels for actions on buttons
LABELS: dict[str, str] = {
    "find_chair": "Find a chair",
    "find_rep": "Find my rep",
    "start_quote": "Start a quote",
    "continue_details": "Continue to details",
    "add_another": "Add another chair",
    "submit": "Submit quote request",
    "edit": "Change something",
    "cancel_quote": "Clear quote",
    "skip": "Skip",
    "start_over": "Start over",
    "browse_catalog": "Browse the catalog",
    "find_a_rep_page": "Rep map",
    "spec_library": "Spec sheets & drawings",
    "contact_page": "Contact sales",
    "back_to_review": "Back to review",
}


def render(template_id: str, **values) -> str:
    text = TEMPLATES[template_id]
    safe = {k: clean_text(str(v), 200) for k, v in values.items()}
    return text.format(**safe)

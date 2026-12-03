"""
Everything Eagle Bot can say. Nothing a model writes is ever shown.

Voice (see the research notes in the 2026-12-03 rewrite):
- Says it is automated in the first message, says what it can do, and names
  the way to a person. It never pretends to be human.
- Short, plain sentences. No exclamation marks, emoji, "please" or a
  catch-all "sorry".
- When it can't help, it says what it can't do and what to try next, without
  blaming the customer. A second miss in a row offers Eagle Chair sales.
- Field errors say what to enter and in what format, reusing the field's
  name (no "invalid").
- A quote here is a quote request: sales replies with pricing. Nothing
  promises timing, stock or CAD files.

Placeholders are filled only from our own records (product names, rep names,
quote numbers, state names) after control characters are stripped. The widget
renders text as React text nodes, never as HTML, so values are not
HTML-escaped here (escaping would show "&amp;" literally).
"""

from backend.services.support_chat.redact import clean_text

BOT_NAME = "Eagle Bot"

TEMPLATES: dict[str, str] = {
    # Start
    "welcome": (
        "Hi, I'm Eagle Bot, Eagle Chair's automated assistant. I can search our chairs, "
        "barstools, booths and tables by style, material, finish or size, look up your "
        "sales rep, or start a quote request. For anything else, Eagle Chair sales can help."
    ),
    "menu_again": "What can I help with next?",
    "resume": "Welcome back. Your conversation is where you left it.",
    "restart": "Starting over. What can I help with?",
    # Not understood (first miss, then a second miss in a row)
    "fallback": (
        "I can't answer that one. I can search the catalog by model number, type, material "
        "or size, like \"6246\", \"upholstered booth\" or \"bar height metal barstool\", "
        "look up a sales rep, or start a quote request."
    ),
    "fallback_repeat": (
        "I'm still not able to help with that. Eagle Chair sales can answer it directly, "
        "or pick one of the options below."
    ),
    "out_of_scope": (
        "I can't look up orders, invoices, returns or account questions. "
        "Eagle Chair sales can help with those."
    ),
    "rate_limited": "Too many messages in a short time. Wait a few minutes, then try again.",
    # Products
    "ask_product": (
        "What are you looking for? Describe it the way you'd spec it: type, material, finish "
        "or size, like \"wood side chair\", \"leather barstool\", \"outdoor\" or \"6246\"."
    ),
    "search_results": "Here's what matches \"{query}\".",
    "search_closest": "Nothing matches all of \"{query}\". These are the closest.",
    "search_type_hint": "Adding a type helps: chair, barstool, booth, table, table top or table base.",
    "search_more": "These are the top {count} matches. Search the full catalog for more.",
    "search_none": "Nothing in the catalog matches \"{query}\". Try fewer words or a model number.",
    "pricing": (
        "I don't share pricing. Pricing depends on finish, upholstery and quantity, so it comes "
        "with your quote from Eagle Chair sales or your rep."
    ),
    "product_one": "Here's the {name}.",
    "product_gone": "That product is no longer available. Search for another one.",
    # Reps
    "ask_state": "Which state is your project in?",
    "rep_found": "Here's your Eagle Chair rep for {state}.",
    "rep_house": "Eagle Chair's main office handles {state}.",
    "rep_international": "Eagle Chair's main office handles projects outside the US.",
    "bad_state": "Enter a US state, like \"Texas\" or \"TX\".",
    # Quote request
    "quote_start": "I'll gather what Eagle Chair sales needs to quote your project. First, which product?",
    "quote_have_items": "Add another product, or continue to your contact and shipping details.",
    "item_added": "Added {qty} × {name} to your quote request.",
    "item_removed": "Removed {name} from your quote request.",
    "item_limit": "A quote request here holds up to 20 products. Sales can add more once it's sent.",
    "item_unknown": "Choose a product from a card in this chat first.",
    "item_bad_quantity": "Enter a quantity from 1 to 10,000.",
    "item_bad_option": "That finish or upholstery isn't offered on the {name}. Choose one from its list.",
    "need_item": "A quote request needs at least one product. Search for one first.",
    "ask_field": "{question}",
    "review": "Check your quote request. Nothing is sent until you select Send quote request.",
    "submitted": (
        "Your quote request is sent. Your reference number is {quote_number}. "
        "We've emailed you a confirmation, and Eagle Chair sales will follow up with pricing."
    ),
    "submitted_rep": (
        "Your quote request is sent. Your reference number is {quote_number}. "
        "We've emailed you a confirmation. {rep}, your rep for {state}, will follow up with pricing."
    ),
    "submit_failed": "Your quote request didn't go through, and nothing was sent. Try again in a moment.",
    "submit_limit": "This connection has sent several quote requests recently. Try again later, or contact Eagle Chair sales.",
    "submit_not_ready": "A few details are still missing.",
    "quote_cancelled": "Quote request cleared. Nothing was sent.",
    "already_submitted": "That quote request was already sent. Your reference number is {quote_number}.",
    # Field errors: what to enter, in what format
    "err_name": "Enter your name, like \"Jordan Smith\".",
    "err_email": "Enter an email address, like name@company.com.",
    "err_phone": "Enter a 10-digit US phone number, like 713-555-0100.",
    "err_company": "Enter your company name, or select Skip.",
    "err_line1": "Enter a street address with a number, like \"1200 Main St\".",
    "err_city": "Enter the city name.",
    "err_state": "Enter a US state, like \"TX\". For projects outside the US, contact Eagle Chair sales.",
    "err_zip": "Enter a 5-digit ZIP code, like 77002.",
}

# Button labels: verbs, saying exactly what happens
LABELS: dict[str, str] = {
    "find_chair": "Search products",
    "find_rep": "Find my sales rep",
    "start_quote": "Start a quote request",
    "continue_details": "Continue to details",
    "add_another": "Add another product",
    "submit": "Send quote request",
    "edit": "Change details",
    "cancel_quote": "Clear quote request",
    "skip": "Skip",
    "browse_catalog": "Browse the catalog",
    "search_catalog": "Search the full catalog",
    "find_a_rep_page": "See the rep map",
    "spec_library": "Spec sheets and drawings",
    "contact_page": "Contact Eagle Chair sales",
    "back_to_review": "Back to review",
}


def render(template_id: str, **values) -> str:
    text = TEMPLATES[template_id]
    safe = {k: clean_text(str(v), 200) for k, v in values.items()}
    return text.format(**safe)

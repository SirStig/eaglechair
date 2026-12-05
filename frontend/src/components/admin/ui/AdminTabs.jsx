/**
 * Text section tabs for long admin editors. One line, gold underline on the
 * active section, sideways scroll when the labels do not fit.
 */
export default function AdminTabs({ tabs, active, onChange, label = 'Sections' }) {
  return (
    <div className="-mx-1 overflow-x-auto">
      <div className="flex w-max min-w-full gap-0.5 border-b border-white/[0.08]" role="tablist" aria-label={label}>
        {tabs.map((tab) => {
          const selected = active === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={selected}
              onClick={() => onChange(tab.id)}
              className={`whitespace-nowrap border-b-2 px-2.5 py-1.5 text-sm font-medium transition-colors ${
                selected
                  ? 'border-primary-500 text-primary-500'
                  : 'border-transparent text-dark-200 hover:text-dark-50'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

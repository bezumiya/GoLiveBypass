export function usePremiumEffects() {
  const initEffects = () => {
    if (import.meta.server) return () => {}

    const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches

    // 1. Cursor specular sheen on glass cards & buttons
    const onPointerMove = (event: PointerEvent) => {
      if (prefersReduced) return
      const target = (event.target as HTMLElement | null)?.closest<HTMLElement>(
        '.button, .path-card, .faq-preview-card, .download-card, .route-card, .discord-cta, .gui-viewer, .product-strip, .decision-card, .header-discord, .theme-toggle, .client-card, .phoenix-banner, .sunbird-card, .krug-choice__card, .krug-step',
      )
      if (!target) return
      const rect = target.getBoundingClientRect()
      const x = ((event.clientX - rect.left) / rect.width) * 100
      const y = ((event.clientY - rect.top) / rect.height) * 100
      target.style.setProperty('--mx', `${x.toFixed(1)}%`)
      target.style.setProperty('--my', `${y.toFixed(1)}%`)
    }

    document.addEventListener('pointermove', onPointerMove, { passive: true })

    // 2. Scroll-triggered reveals for sections and cards
    const revealTargets = Array.from(
      document.querySelectorAll<HTMLElement>(
        '.path-card, .route-card, .step-item, .faq-preview-card, .discord-cta, .download-card, .decision-card, .comparison-card, .limits-grid article, .aftercare-grid article, .client-card, .phoenix-banner, .sunbird-card, .krug-choice__card, .krug-step',
      ),
    )

    if (prefersReduced || typeof IntersectionObserver === 'undefined') {
      revealTargets.forEach((el) => el.classList.add('is-visible'))
      return () => {
        document.removeEventListener('pointermove', onPointerMove)
      }
    }

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            entry.target.classList.add('is-visible')
            observer.unobserve(entry.target)
          }
        }
      },
      { threshold: 0.12, rootMargin: '0px 0px -36px 0px' },
    )

    revealTargets.forEach((el, index) => {
      if (!el.classList.contains('scroll-reveal')) {
        el.classList.add('scroll-reveal')
        el.style.setProperty('--stagger', `${(index % 4) * 75}ms`)
      }
      const rect = el.getBoundingClientRect()
      if (rect.top < window.innerHeight * 0.92) {
        el.classList.add('is-visible')
      } else {
        observer.observe(el)
      }
    })

    return () => {
      document.removeEventListener('pointermove', onPointerMove)
      observer.disconnect()
    }
  }

  return { initEffects }
}

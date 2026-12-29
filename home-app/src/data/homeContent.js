import { articleUrl, projectCardUrl } from '../lib/siteLinks'
import { withUiLang } from '@icue/i18n/withUiLang'
import recruitmentOffice from '../../../public/recruitment/office.jpg?url'
import recruitmentOffice480 from '../../../public/recruitment/responsive/office-480.webp?url'
import recruitmentOffice960 from '../../../public/recruitment/responsive/office-960.webp?url'
import recruitmentEvent from '../../../public/recruitment/event.jpg?url'
import recruitmentEvent480 from '../../../public/recruitment/responsive/event-480.webp?url'
import recruitmentEvent960 from '../../../public/recruitment/responsive/event-960.webp?url'
import recruitmentSurvey from '../../../public/recruitment/survey.jpg?url'
import recruitmentSurvey480 from '../../../public/recruitment/responsive/survey-480.webp?url'
import recruitmentSurvey960 from '../../../public/recruitment/responsive/survey-960.webp?url'
import {
  CONTACT_APP_URL,
  NEWSROOM_URL,
  OUR_WORK_APP_URL,
  PAST_PROJECTS_APP_URL,
  RECRUITMENT_APP_URL,
} from '../lib/routes'

/**
 * The WebP copies that home-app/scripts/optimize-home-photos.mjs makes. A strongly
 * compressed JPG is smaller than its 960px copy, so it is its own `large` one.
 */
const smallCopies = (path, large = `${path}-960.webp 960w`) => `${path}-480.webp 480w, ${large}`

/**
 * Layout and assets live here; English titles, descriptions, and labels live
 * under `home.*` in src/locales/en.json. Card keys join the two structures.
 */
const SECTION_LAYOUT = [
  {
    id: 'home-past-projects',
    key: 'pastProjects',
    linkHref: PAST_PROJECTS_APP_URL,
    cards: [
      { key: 'laoCai', image: '/public/pastProjects/pp_1.jpg', srcSet: smallCopies('/public/pastProjects/responsive/pp_1'), href: projectCardUrl(1) },
      { key: 'subdivision6b', image: '/public/pastProjects/pp_3.jpg', srcSet: smallCopies('/public/pastProjects/responsive/pp_3'), href: projectCardUrl(3) },
      { key: 'dongYen', image: '/public/pastProjects/pp_5.jpg', srcSet: smallCopies('/public/pastProjects/responsive/pp_5', '/public/pastProjects/pp_5.jpg 1054w'), href: projectCardUrl(5) },
    ],
  },
  {
    id: 'home-our-work',
    key: 'ourWork',
    alt: true,
    linkHref: OUR_WORK_APP_URL,
    cards: [
      { key: 'evaluation', image: '/public/work/ourWork_img1.jpg', srcSet: smallCopies('/public/work/responsive/ourWork_img1'), href: OUR_WORK_APP_URL },
      { key: 'quantitySurveying', image: '/public/work/ourWork_img2.jpg', srcSet: smallCopies('/public/work/responsive/ourWork_img2'), href: OUR_WORK_APP_URL },
      { key: 'gapAnalysis', image: '/public/work/ourWork_img3.jpg', srcSet: smallCopies('/public/work/responsive/ourWork_img3'), href: OUR_WORK_APP_URL },
    ],
  },
  {
    id: 'home-news',
    key: 'news',
    linkHref: NEWSROOM_URL,
    cards: [
      { key: 'auCoPark', image: '/public/news/articles/Card_1.jpg', srcSet: smallCopies('/public/news/articles/responsive/card_1'), href: articleUrl(1) },
      { key: 'conservationForum', image: '/public/news/articles/Card_2.jpg', srcSet: smallCopies('/public/news/articles/responsive/card_2', '/public/news/articles/Card_2.jpg 1436w'), href: articleUrl(2) },
      { key: 'yagi', image: '/public/news/articles/Card_3.jpg', srcSet: smallCopies('/public/news/articles/responsive/card_3', '/public/news/articles/Card_3.jpg 1080w'), href: articleUrl(3) },
    ],
  },
  {
    id: 'home-recruitment',
    key: 'recruitment',
    alt: true,
    linkHref: RECRUITMENT_APP_URL,
    cards: [
      { key: 'culture', image: recruitmentOffice, srcSet: `${recruitmentOffice480} 480w, ${recruitmentOffice960} 960w`, href: RECRUITMENT_APP_URL, imageOnly: true },
      { key: 'growth', image: recruitmentEvent, srcSet: `${recruitmentEvent480} 480w, ${recruitmentEvent960} 960w`, href: RECRUITMENT_APP_URL, imageOnly: true },
      { key: 'impact', image: recruitmentSurvey, srcSet: `${recruitmentSurvey480} 480w, ${recruitmentSurvey960} 960w`, href: RECRUITMENT_APP_URL, imageOnly: true },
    ],
  },
]

export function buildHero(t, lang = 'en') {
  return {
    bannerLabel: t('home.hero.bannerLabel'),
    bannerHref: withUiLang(NEWSROOM_URL, lang),
    title: t('home.hero.title'),
    subtitle: t('home.hero.subtitle'),
    ariaLabel: t('home.hero.ariaLabel'),
    actions: [
      { label: t('home.hero.actions.contact'), href: withUiLang(CONTACT_APP_URL, lang), variant: 'primary' },
      { label: t('home.hero.actions.pastProjects'), href: withUiLang(PAST_PROJECTS_APP_URL, lang), variant: 'ghost' },
    ],
  }
}

export function buildHomeSections(t, lang = 'en') {
  return SECTION_LAYOUT.map((section) => ({
    id: section.id,
    alt: section.alt,
    linkHref: withUiLang(section.linkHref, lang),
    title: t(`home.sections.${section.key}.title`),
    description: t(`home.sections.${section.key}.description`),
    linkLabel: t(`home.sections.${section.key}.linkLabel`),
    cards: section.cards.map((card) => ({
      image: card.image,
      srcSet: card.srcSet,
      href: withUiLang(card.href, lang),
      imageOnly: card.imageOnly,
      title: t(`home.sections.${section.key}.cards.${card.key}.title`),
      description: t(`home.sections.${section.key}.cards.${card.key}.description`),
      imageAlt: t(`home.sections.${section.key}.cards.${card.key}.imageAlt`),
    })),
  }))
}

/** Stable across languages — the beam network only needs the shape. */
export const SECTION_COUNT = SECTION_LAYOUT.length
export const CARD_COUNTS = SECTION_LAYOUT.map((section) => section.cards.length)

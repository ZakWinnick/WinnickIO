// The words and links on the fixed pages. Edit here.
export const LINKS = [
  ['Bluesky', '@winnick.io', 'https://bsky.app/profile/winnick.io'],
  ['GitHub', '@zakwinnick', 'https://github.com/zakwinnick'],
  ['Instagram', '@currentheading', 'https://instagram.com/currentheading'],
  ['LinkedIn', 'in/zakwinnick', 'https://linkedin.com/in/zakwinnick'],
  ['Mastodon', '@zakwinnick@mastodon.social', 'https://mastodon.social/@zakwinnick'],
  ['X', '@zakwinnick', 'https://x.com/zakwinnick'],
  ['YouTube', '@currentheading', 'https://youtube.com/@currentheading'],
];

export const PROJECTS = [
  ['Work', [
    ['Current Mile', 'EV Charging Network', 'A hospitality-driven, premium EV charging network. Formerly Rangeway.', [['Visit the Site', 'https://currentmile.com']]],
    ['Westridge Private Aviation', 'Private Aircraft Charter', 'A charter brokerage based in Napa, sourcing aircraft from certificated operators worldwide.', [['Visit the Site', 'https://flywestridge.com']]],
  ]],
  ['Media', [
    ['Current Heading', 'Video and Photography', 'Films and photographs on EV ownership and charging infrastructure.', [['Watch on YouTube', 'https://youtube.com/@currentheading'], ['Visit the Site', 'https://currentheading.com']]],
    ['Ground Loop', 'Podcast', 'The audio side of Current Heading. Longer conversations about EV ownership, charging infrastructure, and the people shaping both.', [['Listen', 'https://podcast.currentheading.com']]],
  ]],
  ['Apps', [
    ['RivSpotter', 'Web App', 'Find Rivian locations: chargers, Spaces, service, and more.', [['Visit the Site', 'https://rivspotter.com']]],
    ['Overlook', 'Charge Management System', 'The software that runs the chargers.', [['Visit the Site', 'https://overlookcms.com']]],
  ]],
  ['Community', [
    ['Bay Area Rivian Club', () => (Date.now() < Date.parse('2027-01-01T08:00:00Z') ? 'Incoming President' : 'President'), 'The Bay Area chapter of Rivian Clubs of America.', [['Visit the Site', 'https://bayarearivianclub.com']]],
  ]],
];

export const BIO = {
  lead: 'I’m a founder, photographer, and EV owner in Napa, California.',
  rest: [
    'I spent 15 years in luxury hotels, including Wynn Las Vegas and The Cosmopolitan, in front office and guest experience. That’s where both of my companies come from: Current Mile, an EV charging network built around the stop, and Westridge, a private aircraft charter brokerage.',
    'I studied cinematography and photography in college. The camera still comes along, mostly pointed at electric trucks and charging stations for Current Heading.',
    'My dad, Terry Winnick, helped build the Universal Studio Tour, and I share something about him every Father’s Day. The rest of the time I’m out with the Bay Area Rivian Club, learning to fly, or walking a rescue husky.',
  ],
};
export const EMAIL = 'hello@currentheading.com';

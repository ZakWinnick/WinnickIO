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
    ['Current Heading', 'Video', 'Videos on EV ownership and charging infrastructure.', [['Watch on YouTube', 'https://youtube.com/@currentheading'], ['Visit the Site', 'https://currentheading.com']]],
    ['Ground Loop', 'Podcast', 'The audio side of Current Heading. Longer conversations about EV ownership, charging infrastructure, and the people shaping both.', [['Listen', 'https://podcast.currentheading.com']]],
  ]],
  ['Apps', [
    ['RivSpotter', 'Web App', 'Find Rivian locations: chargers, Spaces, service, and more.', [['Visit the Site', 'https://rivspotter.com']]],
    ['Code to Adventure', 'Web App', 'A community-run directory of Rivian referral codes. It picks one at random.', [['Visit the Site', 'https://codetoadventure.com']]],
    ['Overlook', 'Charge Management System', 'The software that runs the chargers.', [['Visit the Site', 'https://overlookcms.com']]],
  ]],
  ['Community', [
    ['Bay Area Rivian Club', () => (Date.now() < Date.parse('2027-01-01T08:00:00Z') ? 'Incoming President' : 'President'), 'The Bay Area chapter of Rivian Clubs of America.', [['Visit the Site', 'https://bayarearivianclub.com']]],
    ['NorCal EVs', 'Executive Director', 'Northern California’s community for EV owners, whatever they drive.', [['Visit the Site', 'https://norcalevs.org']]],
  ]],
];

export const BIO = {
  description: 'Zak Winnick lives in Napa and runs Current Mile, an EV charging network, and Westridge Private Aviation, an aircraft charter brokerage.',
  lead: 'I live in Napa and run two companies: Current Mile, an EV charging network, and Westridge Private Aviation, an aircraft charter brokerage.',
  rest: [
    'Before that, I spent 15 years in hotels, mostly in Las Vegas and Nashville. I worked the front desk, guest relations, and IT. I’ve also done IT for a few tech companies.',
    'Most of my free time goes to EVs. I run NorCal EVs and I’m on the board of the Bay Area Rivian Club. I also talk about EVs on YouTube and my podcast, Ground Loop.',
  ],
};
export const EMAIL = 'hello@currentheading.com';

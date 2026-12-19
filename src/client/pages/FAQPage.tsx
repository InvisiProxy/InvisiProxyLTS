import {
	Keywords,
	titled,
	Inline,
	route,
	SEO,
	translate,
} from '../document-helpers.tsx';
import { ParticlesScript, PageScripts } from '../components/HeadScripts.tsx';
import HeadContent from '../components/HeadContent.tsx';
import SocialMeta from '../components/SocialMeta.tsx';
import AntiExfil from '../components/AntiExfil.tsx';
import Header from '../components/Header.tsx';
import FAQ from '../components/FAQ.tsx';
import Footer from '../components/Footer.tsx';
import HeroPanel from '../components/HeroPanel.tsx';
import Placements from '../components/Placements.tsx';

export default function FAQPage() {
	return (
		<>
			<Keywords />
			<AntiExfil />
			<div id="header" class="fullwidth">
				<Header />
			</div>
			<div id="background" class="fullwidth"></div>
			<Keywords />
			<HeroPanel>
				<FAQ />
			</HeroPanel>
			<Placements />
			<div id="footer" class="fullwidth">
				<Footer />
			</div>
			<Keywords />
			<Inline>
				<script src={route('assets/js/card.js', 'inline')} />
			</Inline>
		</>
	);
}

export function Head() {
	return (
		<>
			<title>
				{titled(
					translate('faq.meta.title'),
					translate('header.faq.label')
				)}
			</title>
			<SEO>
				<meta
					name="robots"
					content="index, follow, max-image-preview:large"
				/>
				<meta
					name="description"
					content={translate('faq.meta.description')}
				/>
			</SEO>
			<SocialMeta
				title={translate('faq.meta.title')}
				description={translate('faq.meta.social')}
			/>
			<HeadContent />
			<ParticlesScript />
			<PageScripts />
		</>
	);
}

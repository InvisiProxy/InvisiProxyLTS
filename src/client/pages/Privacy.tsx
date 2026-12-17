import { Keywords, titled, translate } from '../document-helpers.tsx';
import {
	ParticlesScript,
	PageScripts,
	PageDescription,
} from '../components/HeadScripts.tsx';
import HeadContent from '../components/HeadContent.tsx';
import AntiExfil from '../components/AntiExfil.tsx';
import Header from '../components/Header.tsx';
import Terms from '../components/Terms.tsx';
import Footer from '../components/Footer.tsx';
import HeroPanel from '../components/HeroPanel.tsx';
import Placements from '../components/Placements.tsx';

export default function Privacy() {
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
				<Terms />
			</HeroPanel>
			<Keywords />
			<Placements />
			<div id="footer" class="fullwidth">
				<Footer />
			</div>
			<Keywords />
		</>
	);
}

export function Head() {
	return (
		<>
			<title>
				{titled('InvisiProxy LTS', translate('header.privacy.label'))}
			</title>
			<PageDescription />
			<HeadContent />
			<ParticlesScript />
			<PageScripts common={false} />
		</>
	);
}

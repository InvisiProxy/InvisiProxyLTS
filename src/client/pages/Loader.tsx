import Challenge from '../components/Challenge.tsx';
import { ChallengeHead } from '../components/HeadContent.tsx';
import { Inline, Keywords, route } from '../document-helpers.tsx';

export default function Loader() {
	return (
		<>
			<Keywords />
			<Keywords />
			<Keywords />
			<Keywords />
			<Challenge />
			<Inline>
				<script src={route('assets/js/loader.js', 'inline')} />
			</Inline>
			<Keywords />
			<Keywords />
		</>
	);
}

export function Head() {
	return <ChallengeHead themeColor="#0d1117" />;
}

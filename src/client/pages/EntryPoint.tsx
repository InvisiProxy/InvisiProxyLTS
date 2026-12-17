import Challenge from '../components/Challenge.tsx';
import { ChallengeHead } from '../components/HeadContent.tsx';
import { Inline, Keywords, route, values } from '../document-helpers.tsx';

export default function EntryPoint() {
	return (
		<>
			<Keywords />
			<Keywords />
			<Keywords />
			<Keywords />
			<script
				innerHTML={`
      localStorage.setItem('${values.storageNamespace}-loader-key', navigator.userAgent);
    `}
			/>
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
	return <ChallengeHead themeColor="#434c5e" />;
}

import { Link } from 'react-router-dom'
import { paths } from '../../../lib/constants'

const PokemonEvolutionsList = ({ evolutions }: { evolutions: string[] }) => {
	if (evolutions.length === 0) {
		return null
	}

	return (
		<ul aria-live="polite" className="mb-4 inline-flex gap-4">
			{evolutions.map((evolution) => (
				<li key={evolution} className="rounded-lg bg-stone-200 p-2 capitalize">
					<Link className="text-blue-500 hover:underline" to={`${paths.BASE}${evolution}`}>
						{evolution}
					</Link>
				</li>
			))}
		</ul>
	)
}

export default PokemonEvolutionsList

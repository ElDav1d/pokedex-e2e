import { PokemonStat } from '../domain/value-objects/PokemonStat'
import PokemonEvolutions from './PokemonEvolutions'
import PokemonStats from './PokemonStats'

export interface IPokemonDetailDataProps {
	imageUrl: string
	name: string
	evolutions: string[]
	stats: PokemonStat[]
}

const PokemonDetailData = ({ imageUrl, name, evolutions, stats }: IPokemonDetailDataProps) => (
	<section className="mb-4 flex flex-col gap-4 rounded-lg bg-stone-600 p-4 md:flex-row">
		<img className="w-full object-contain md:w-80 xl:w-86" src={imageUrl} alt={name} />
		<div className="w-full">
			{evolutions.length > 0 && <PokemonEvolutions evolutions={evolutions} />}
			{stats.length > 0 && <PokemonStats stats={stats} />}
		</div>
	</section>
)

export default PokemonDetailData

const PokemonDetailTypesPokemonList = ({ pokemonNames }: { pokemonNames: string[] }) => (
	<ul className="mt-4 mb-2 flex flex-wrap gap-2" aria-live="polite">
		{pokemonNames.map((name) => (
			<li className="capitalize" key={name}>
				{name}
			</li>
		))}
	</ul>
)

export default PokemonDetailTypesPokemonList

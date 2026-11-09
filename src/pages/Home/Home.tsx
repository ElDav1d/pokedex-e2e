import { SelectPokemonType } from '../../features/select-pokemon-type'
import { PokemonListSection } from '../../features/pokemon-list'

const Home = () => {
	return (
		<>
			<header className="mx-6 my-6 max-w-[1240px] xl:mx-auto">
				<h1 className="l:text-2xl text-xl xl:text-3xl">Pokemon Dashboard</h1>
			</header>
			<main className="mx-6 my-6 max-w-[1240px] xl:mx-auto">
				<article>
					<SelectPokemonType />
					<PokemonListSection />
				</article>
			</main>
		</>
	)
}

export default Home

import { Link, useParams } from 'react-router-dom'

import { PokemonDetail } from '../../features/pokemon-detail'

const Detail = () => {
	const { name } = useParams()

	return (
		<>
			<header className="w-fulL mx-6 my-6 max-w-[1240px] xl:mx-auto">
				<h1 className="text-3xl capitalize xl:text-5xl">{name}</h1>
				<nav>
					<Link to="/" className="text-blue-500 hover:underline">
						Home
					</Link>
				</nav>
			</header>
			<main className="mx-6 my-6 max-w-[1240px] xl:mx-auto">
				<article>{name && <PokemonDetail name={name} />}</article>
			</main>
		</>
	)
}

export default Detail

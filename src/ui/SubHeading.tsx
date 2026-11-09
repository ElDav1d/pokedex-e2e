export interface SubHeadingProps extends React.HTMLAttributes<HTMLHeadingElement> {
	title: string
}

const SubHeading = ({ title, ...props }: SubHeadingProps) => {
	return (
		<h2 className="l:text-xl mb-4 text-lg xl:text-2xl" {...props}>
			{title}
		</h2>
	)
}

export default SubHeading
